import { PermissionFlagsBits, ChannelType } from 'discord.js';
import { createEmbed, successEmbed } from '../../../utils/embeds.js';
import { getServerCounters, saveServerCounters, updateCounter, getCounterBaseName } from '../../../services/serverstatsService.js';
import { logger } from '../../../utils/logger.js';
import { InteractionHelper } from '../../../utils/interactionHelper.js';
import { replyUserError, ErrorTypes } from '../../../utils/errorHandler.js';

export async function handlePreset(interaction, client) {
    const guild = interaction.guild;
    const categoryName = interaction.options.getString("category_name") || "📊 ICN NETWORK STATS";
    const volumeViewRole = interaction.options.getRole("volume_view_role");

    try {
        await InteractionHelper.safeDefer(interaction);
    } catch (error) {
        logger.error("Failed to defer reply:", error);
        return;
    }

    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
        await replyUserError(interaction, { type: ErrorTypes.PERMISSION, message: 'You need **Manage Channels** permission to run stats setup.' }).catch(logger.error);
        return;
    }

    try {
        // 1. Create the category channel at the very top (position: 0) with locked permissions
        const category = await guild.channels.create({
            name: categoryName,
            type: ChannelType.GuildCategory,
            position: 0,
            permissionOverwrites: [
                {
                    id: guild.roles.everyone.id,
                    allow: [PermissionFlagsBits.ViewChannel],
                    deny: [
                        PermissionFlagsBits.Connect,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.Speak
                    ]
                },
                {
                    id: client.user.id,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.ManageChannels,
                        PermissionFlagsBits.Connect
                    ]
                }
            ],
            reason: `Stats Preset Category created by ${interaction.user.tag}`
        });

        // 2. Define the 6 stats preset channels matching the ICN Network layout
        const presets = [
            { type: 'calendar', restrict: false },
            { type: 'members', restrict: false },
            { type: 'active', restrict: false },
            { type: 'transactions', restrict: false },
            { type: 'usdt_volume', restrict: Boolean(volumeViewRole) },
            { type: 'todays_usdt_volume', restrict: Boolean(volumeViewRole) }
        ];

        const counters = await getServerCounters(client, guild.id);
        const createdChannels = [];
        const baseTime = Date.now();

        for (let i = 0; i < presets.length; i++) {
            const preset = presets[i];

            // Build locked channel permission overwrites:
            // @everyone: ViewChannel allowed, Connect/SendMessages/Speak denied (locked padlock 🔒)
            const permissionOverwrites = [
                {
                    id: guild.roles.everyone.id,
                    allow: [PermissionFlagsBits.ViewChannel],
                    deny: [
                        PermissionFlagsBits.Connect,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.Speak
                    ]
                },
                {
                    id: client.user.id,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.ManageChannels,
                        PermissionFlagsBits.Connect
                    ]
                }
            ];

            // If volume view role is specified and preset is restricted
            if (preset.restrict && volumeViewRole) {
                permissionOverwrites[0].allow = [];
                permissionOverwrites[0].deny.push(PermissionFlagsBits.ViewChannel);
                permissionOverwrites.push({
                    id: volumeViewRole.id,
                    allow: [PermissionFlagsBits.ViewChannel],
                    deny: [
                        PermissionFlagsBits.Connect,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.Speak
                    ]
                });
            }

            // Check if counter already exists
            const duplicate = counters.find(c => c.type === preset.type);
            if (duplicate) {
                let channel = guild.channels.cache.get(duplicate.channelId);
                if (!channel) {
                    try {
                        channel = await guild.channels.fetch(duplicate.channelId);
                    } catch {}
                }
                if (channel) {
                    try {
                        await channel.setParent(category.id, { lockPermissions: false });
                        await channel.permissionOverwrites.set(permissionOverwrites);
                        createdChannels.push({ channel, counter: duplicate });
                    } catch (err) {
                        logger.error(`Failed to move existing stats channel ${channel.id} to new category:`, err);
                    }
                }
                continue;
            }

            const baseChannelName = getCounterBaseName(preset.type);

            const channel = await guild.channels.create({
                name: baseChannelName,
                type: ChannelType.GuildVoice,
                parent: category.id,
                permissionOverwrites: permissionOverwrites,
                reason: `Stats Preset Counter Channel (${preset.type}) created by ${interaction.user.tag}`
            });

            const newCounter = {
                id: (baseTime + i).toString(),
                type: preset.type,
                channelId: channel.id,
                guildId: guild.id,
                createdAt: new Date().toISOString(),
                enabled: true,
                viewRoleId: (preset.restrict && volumeViewRole) ? volumeViewRole.id : null
            };

            counters.push(newCounter);
            createdChannels.push({ channel, counter: newCounter });
        }

        // Save to DB
        const saved = await saveServerCounters(client, guild.id, counters);
        if (!saved) {
            for (const { channel } of createdChannels) {
                await channel.delete().catch(() => null);
            }
            await category.delete().catch(() => null);
            await replyUserError(interaction, { type: ErrorTypes.UNKNOWN, message: 'Failed to save preset statistics database data. Rollback complete.' }).catch(logger.error);
            return;
        }

        // Apply immediately
        for (const { counter } of createdChannels) {
            await updateCounter(client, guild, counter);
        }

        const successMessage = `**Stats Preset Configured Successfully!**\n\n` +
            `• Category: ${category}\n` +
            `• Created/Updated **${createdChannels.length}** locked counter channels inside it.\n` +
            (volumeViewRole ? `• Restricted **Volume** visibility to: ${volumeViewRole}\n` : '') +
            `\nAll channels are locked (read-only) and will automatically sync in real-time on P2P/member events and every 15 minutes! Use \`/serverstats list\` to inspect them.`;

        await InteractionHelper.safeEditReply(interaction, {
            embeds: [successEmbed(successMessage)]
        }).catch(logger.error);

    } catch (error) {
        logger.error("Error setting up stats preset:", error);
        await replyUserError(interaction, { type: ErrorTypes.UNKNOWN, message: 'An error occurred while deploying the stats preset. Please verify bot channel permissions.' }).catch(logger.error);
    }
}
