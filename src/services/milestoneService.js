import { EmbedBuilder, AttachmentBuilder, ChannelType, PermissionFlagsBits } from 'discord.js';
import { existsSync } from 'fs';
import { join } from 'path';
import { logger } from '../utils/logger.js';
import { getColor } from '../config/bot.js';
import { unwrapReplitData } from '../utils/database.js';
import { logEvent, EVENT_TYPES } from './loggingService.js';
import { generateMilestoneCard } from '../utils/milestoneCard.js';

const activeMilestoneLocks = new Set();

// Configuration keys
export const getMilestoneChannelKey = (guildId) => `guild:${guildId}:milestone:channelId`;
export const getReachedMilestonesKey = (guildId) => `guild:${guildId}:milestone:reached`;

export function getMilestonesUpTo(count) {
  const milestones = [500, 1000, 1500, 2000, 3000, 4000];

  // From 4,000 onwards: steps of 1,000
  if (count > 4000) {
    const step = 1000;
    const limit = Math.ceil(count / step) * step + step;
    for (let m = 5000; m <= limit; m += step) {
      if (!milestones.includes(m)) milestones.push(m);
    }
  }

  return milestones.filter(m => m <= count).sort((a, b) => a - b);
}

/**
 * Determines the next milestone targets.
 */
export function getNextMilestone(currentMilestone) {
  const list = getMilestonesUpTo(currentMilestone + 10000);
  const currentIndex = list.indexOf(currentMilestone);
  if (currentIndex !== -1 && currentIndex < list.length - 1) {
    return list[currentIndex + 1];
  }
  // Fallbacks if not found in list
  if (currentMilestone < 500) return 500;
  if (currentMilestone < 1000) return 1000;
  if (currentMilestone < 2000) return currentMilestone + 500;
  return currentMilestone + 1000;
}

/**
 * Finds the milestone channel in the guild.
 * Checks the database configuration first, then falls back to auto-detecting by name.
 */
export async function getMilestoneChannel(guild, client) {
  const isTextChannel = (c) => c && (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement);

  if (client && client.db) {
    try {
      const channelId = unwrapReplitData(await client.db.get(getMilestoneChannelKey(guild.id)));
      if (channelId) {
        const configuredChannel = guild.channels.cache.get(channelId) ||
          await guild.channels.fetch(channelId).catch(() => null);
        if (isTextChannel(configuredChannel)) {
          return configuredChannel;
        }
      }
    } catch (err) {
      logger.error('Error fetching milestone channel from database:', err);
    }
  }

  // Fallback: auto-detect channel by name (prioritize exact "milestone" match first)
  const guildChannels = await guild.channels.fetch().catch(() => null) || guild.channels.cache;
  const textChannels = Array.from(guildChannels.values()).filter(isTextChannel);

  const exactMatch = textChannels.find(c => c.name.toLowerCase() === 'milestone');
  if (exactMatch) return exactMatch;

  const pluralMatch = textChannels.find(c => c.name.toLowerCase() === 'milestones');
  if (pluralMatch) return pluralMatch;

  const normalizedMatch = textChannels.find(c => {
    const clean = c.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    return clean === 'milestone' || clean === 'milestones';
  });
  if (normalizedMatch) return normalizedMatch;

  const partialMatch = textChannels.find(c => c.name.toLowerCase().includes('milestone'));
  return partialMatch || null;
}

/**
 * Triggered on member join. Checks if a milestone is reached and announces it.
 */
export async function checkAndAnnounceMilestone(member, observedMemberCount = null) {
  const { guild, client } = member;
  if (!client?.db || !guild) return;

  const memberCount = typeof observedMemberCount === 'number' ? observedMemberCount : guild.memberCount;
  if (memberCount < 500) {
    // Ensure DB is initialized below 500 so 500th join is always recognized cleanly
    const reachedKey = getReachedMilestonesKey(guild.id);
    const existing = unwrapReplitData(await client.db.get(reachedKey).catch(() => null));
    if (existing === null || existing === undefined) {
      await client.db.set(reachedKey, []).catch(() => null);
    }
    return;
  }

  const lockKey = `${guild.id}:${memberCount}`;
  if (activeMilestoneLocks.has(lockKey)) return;
  activeMilestoneLocks.add(lockKey);

  try {
    const reachedKey = getReachedMilestonesKey(guild.id);
    let reachedMilestones = unwrapReplitData(await client.db.get(reachedKey));

    // If DB was never initialized and guild is already strictly ABOVE 500, mark completed silently so we don't trigger late.
    // If guild hit exactly 500, proceed so the 500 milestone announces on time.
    if (reachedMilestones === null || reachedMilestones === undefined) {
      if (memberCount > 500) {
        const eligibleMilestones = getMilestonesUpTo(memberCount);
        const initialRecords = eligibleMilestones.map(m => ({
          milestone: m,
          userId: 'N/A',
          userTag: 'System/Initialization',
          userAvatar: null,
          reachedAt: new Date().toISOString()
        }));
        await client.db.set(reachedKey, initialRecords);
        logger.info(`Initialized milestone tracking for guild ${guild.name} (${guild.id}). Marked ${eligibleMilestones.length} milestones as completed.`);
        return;
      }
      reachedMilestones = [];
    }

    const reachedNumbers = reachedMilestones.map(m => typeof m === 'object' ? m.milestone : m);

    // Find all milestones <= current count
    const eligibleMilestones = getMilestonesUpTo(memberCount);

    // Find unannounced ones
    const unannounced = eligibleMilestones.filter(m => !reachedNumbers.includes(m));
    if (unannounced.length === 0) {
      return;
    }

    // Select the largest new milestone to announce
    const newMilestone = Math.max(...unannounced);
    const nextMilestone = getNextMilestone(newMilestone);

    // Strict exact-count check: trigger ONLY when total member count equals the milestone (not before, not late)
    const isExactMatch = memberCount === newMilestone;

    const newRecord = {
      milestone: newMilestone,
      userId: isExactMatch ? member.user.id : 'N/A',
      userTag: isExactMatch ? member.user.tag : 'System/Skipped',
      userAvatar: isExactMatch ? member.user.displayAvatarURL({ extension: 'png', size: 128 }) : null,
      reachedAt: new Date().toISOString()
    };

    const updatedReached = [...reachedMilestones, newRecord];
    for (const m of eligibleMilestones) {
      if (m < newMilestone && !reachedNumbers.includes(m)) {
        updatedReached.push({
          milestone: m,
          userId: 'N/A',
          userTag: 'System/Imported',
          userAvatar: null,
          reachedAt: new Date().toISOString()
        });
      }
    }

    if (isExactMatch) {
      const announced = await announceMilestoneCelebration(guild, client, newMilestone, memberCount, member, nextMilestone);
      if (!announced) {
        logger.warn(`Milestone ${newMilestone} announcement could not be sent in guild ${guild.name} (${guild.id}); leaving unrecorded.`);
        return;
      }

      await client.db.set(reachedKey, updatedReached);
      if (newMilestone !== 500) {
        await assignMilestoneLegendRole(guild, member);
      }
    } else {
      await client.db.set(reachedKey, updatedReached);
      logger.info(`Milestone ${newMilestone} marked completed silently for guild ${guild.name} (Count: ${memberCount} !== ${newMilestone}).`);
    }
  } catch (error) {
    logger.error('Error in checkAndAnnounceMilestone:', error);
  } finally {
    activeMilestoneLocks.delete(lockKey);
  }
}

/**
 * Assigns or creates a special gold role for the triggering member
 */
async function assignMilestoneLegendRole(guild, member) {
  if (!member) return;
  try {
    let milestoneRole = guild.roles.cache.find(r => r.name.toLowerCase() === 'milestone legend');
    if (!milestoneRole) {
      milestoneRole = await guild.roles.create({
        name: 'Milestone Legend',
        color: '#FFD700', // Gold
        hoist: true,
        reason: 'Role created for members who trigger a server milestone'
      });
      logger.info(`Auto-created "Milestone Legend" role in guild ${guild.name}`);
    }

    await member.roles.add(milestoneRole);
    logger.info(`Assigned Milestone Legend role to user ${member.user.tag}`);
  } catch (err) {
    logger.warn(`Could not manage/assign Milestone Legend role in guild ${guild.id}: ${err.message}`);
  }
}

function getOrdinalSuffix(num) {
  const j = num % 10;
  const k = num % 100;
  if (j === 1 && k !== 11) {
    return "st";
  }
  if (j === 2 && k !== 12) {
    return "nd";
  }
  if (j === 3 && k !== 13) {
    return "rd";
  }
  return "th";
}

const REQUIRED_MILESTONE_PERMS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.MentionEveryone
];

/**
 * Checks bot permissions in the milestone channel and automatically adds
 * a bot-only channel overwrite if any required permission is missing (when permitted by Discord).
 */
export async function ensureMilestoneChannelPermissions(guild, client, knownChannel = null) {
  try {
    const channel = knownChannel || await getMilestoneChannel(guild, client);
    if (!channel) {
      return { found: false, ready: false, channel: null };
    }

    const me = guild.members?.me || (client?.user?.id ? await guild.members.fetch(client.user.id).catch(() => null) : null);
    if (!me) {
      return { found: true, ready: false, channel };
    }

    let perms = channel.permissionsFor?.(me);
    const hasAll = perms?.has?.(REQUIRED_MILESTONE_PERMS);

    if (!hasAll && channel.permissionOverwrites?.edit) {
      await channel.permissionOverwrites.edit(me, {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        MentionEveryone: true
      }).catch((err) => {
        logger.debug(`Could not auto-update overwrites in #${channel.name} (${channel.id}): ${err.message}`);
      });
      perms = channel.permissionsFor?.(me);
    }

    const canSend = Boolean(perms?.has?.([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles]));
    const canMentionEveryone = Boolean(perms?.has?.(PermissionFlagsBits.MentionEveryone));

    return { found: true, ready: canSend, canMentionEveryone, channel };
  } catch (err) {
    logger.debug(`Error checking milestone channel permissions in guild ${guild?.id}: ${err.message}`);
    return { found: false, ready: false, channel: knownChannel };
  }
}

/**
 * Prepares and sends the celebration announcement.
 */
export async function announceMilestoneCelebration(guild, client, milestone, memberCount, member, nextMilestone) {
  const channel = await getMilestoneChannel(guild, client);
  if (!channel) {
    logger.warn(`No milestone channel configured or found in guild ${guild.name} (${guild.id}).`);
    return false;
  }

  const permCheck = await ensureMilestoneChannelPermissions(guild, client, channel);
  if (permCheck.found && !permCheck.ready) {
    logger.warn(`Bot appears to lack ViewChannel/SendMessages/AttachFiles in #${channel.name} (${channel.id}); still attempting send.`);
  }

  try {
    let celebrationMsg;

    if (milestone === 500) {
      const customImagePath = join(process.cwd(), 'src/assets/milestone_500.jpg');
      if (!existsSync(customImagePath)) {
        logger.error(`Custom 500 milestone image missing at ${customImagePath}`);
        return false;
      }

      const attachment = new AttachmentBuilder(customImagePath, { name: 'milestone-500.jpg' });
      celebrationMsg = await channel.send({
        content: '@everyone',
        files: [attachment],
        allowedMentions: { parse: ['everyone'] }
      });
    } else {
      const avatarUrl = member ? member.user.displayAvatarURL({ extension: 'png', size: 256 }) : null;
      const username = member ? member.user.username : 'Special Guest';
      const guildIconUrl = guild.iconURL({ extension: 'png', size: 256 });

      // Generate custom canvas card
      const attachment = await generateMilestoneCard(
        avatarUrl,
        username,
        guild.name,
        guildIconUrl,
        milestone
      );

      const suffix = getOrdinalSuffix(milestone);
      const celebrationEmbed = new EmbedBuilder()
        .setColor(getColor('success', '#F1C40F')) // Gold / Success color
        .setTitle('🌟 SERVER MILESTONE ACHIEVED! 🌟')
        .setDescription(
          `## We have officially reached **${milestone.toLocaleString()}** members! 🚀\n\n` +
          `A huge thank you to our **${milestone.toLocaleString()}${suffix}** member, ${member ? member.toString() : 'someone special'}! 💖\n\n` +
          `We are incredibly grateful for each and every one of you who makes this server such a wonderful place. Our community is growing stronger, more active, and more amazing every single day! Let's keep this momentum going! ✨\n\n` +
          `🏆 **Next Target:** \`${nextMilestone.toLocaleString()}\` members! Can we hit it? Let's go! 🔥`
        )
        .setImage(`attachment://milestone-${milestone}.png`)
        .setTimestamp()
        .setFooter({ text: `${guild.name} • Journey to ${nextMilestone.toLocaleString()}`, iconURL: guildIconUrl });

      celebrationMsg = await channel.send({ embeds: [celebrationEmbed], files: [attachment] });
    }

    // Attempt to pin the celebration message for extra premium feel
    await celebrationMsg.pin().catch(() => null);

    // Log the milestone event in the audit log
    try {
      await logEvent({
        client,
        guildId: guild.id,
        eventType: EVENT_TYPES.GUILD_MEMBER_UPDATE || 'moderation.milestone',
        data: {
          title: '🏆 Server Milestone Reached',
          lines: [
            `**Milestone:** ${milestone.toLocaleString()} members`,
            `**Actual Member Count:** ${memberCount}`,
            `**Milestone Channel:** <#${channel.id}>`,
            `**Trigger Member:** ${member ? member.toString() : 'N/A'}`
          ],
          quoted: false,
          color: 0xF1C40F
        }
      });
    } catch (logErr) {
      logger.debug('Failed to log milestone event:', logErr);
    }

    return true;
  } catch (error) {
    logger.error('Failed to send milestone celebration:', error);
    return false;
  }
}
