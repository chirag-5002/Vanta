import { EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { infoEmbed } from '../../../utils/embeds.js';
import { getP2PConfig, getP2PDealById, isP2PStaffOrAdmin } from '../../../services/p2pService.js';

export const vouchButtonHandler = {
    name: 'p2p_vouch_btn',
    async execute(interaction, client, args) {
        const dealId = args[0] || 'GENERAL';

        const modal = new ModalBuilder()
            .setCustomId(`p2p_vouch_modal:${dealId}`)
            .setTitle('Submit Deal Vouch & Feedback');

        const ratingInput = new TextInputBuilder()
            .setCustomId('rating')
            .setLabel('Rating (1 to 5 Stars)')
            .setPlaceholder('5')
            .setStyle(TextInputStyle.Short)
            .setMinLength(1)
            .setMaxLength(1)
            .setRequired(true);

        const feedbackInput = new TextInputBuilder()
            .setCustomId('feedback')
            .setLabel('Vouch Comment / Trade Review')
            .setPlaceholder('Legit trader! Very fast USDT transfer. Highly recommended +rep')
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(5)
            .setMaxLength(500)
            .setRequired(true);

        const row1 = new ActionRowBuilder().addComponents(ratingInput);
        const row2 = new ActionRowBuilder().addComponents(feedbackInput);

        modal.addComponents(row1, row2);

        await interaction.showModal(modal);
    }
};

export const gotoVouchButtonHandler = {
    name: 'p2p_goto_vouch',
    async execute(interaction, client, args) {
        const vouchChannelId = args[0];
        if (!vouchChannelId || vouchChannelId === 'default') {
            return await interaction.reply({
                embeds: [infoEmbed('Vouch Channel', 'Please check the server vouches / feedback channel.')],
                flags: MessageFlags.Ephemeral
            });
        }

        return await interaction.reply({
            content: `👉 Head over to <#${vouchChannelId}> to view and leave trader vouches!`,
            flags: MessageFlags.Ephemeral
        });
    }
};

function hasStaffAuditAccess(interaction, config) {
    if (interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
        return true;
    }
    return isP2PStaffOrAdmin(interaction.member, config);
}

export const dealAuditButtonHandler = {
    name: 'p2p_deal_audit',
    async execute(interaction, client, args) {
        const dealId = args[0];
        const config = await getP2PConfig(interaction.guildId).catch(() => null);
        if (!hasStaffAuditAccess(interaction, config)) {
            return await interaction.reply({
                content: '❌ Only ICN Staff / Admins can view full transaction audit details.',
                flags: MessageFlags.Ephemeral
            });
        }

        const deal = await getP2PDealById(interaction.guildId, dealId);
        if (!deal) {
            return await interaction.reply({
                content: `⚠️ Could not find audit record for \`${dealId}\` in the database.`,
                flags: MessageFlags.Ephemeral
            });
        }

        const botId = client?.user?.id;
        const formatParty = (id, name) => (id === 'server' || id === botId)
            ? '@USDT MarketPlace'
            : `<@${id}> (\`${id}\`${name ? ` • ${name}` : ''})`;

        const unixTs = deal.timestamp ? Math.floor(new Date(deal.timestamp).getTime() / 1000) : null;
        const embed = new EmbedBuilder()
            .setTitle(`🔍 Admin Audit — ${deal.dealId}`)
            .setColor('#F59E0B')
            .setDescription([
                `• **Buyer:** ${formatParty(deal.buyerId, deal.buyerName)}`,
                `• **Seller:** ${formatParty(deal.sellerId, deal.sellerName)}`,
                `• **Amount:** \`${deal.usdtAmount} USDT\` (≈ \`$${deal.usdAmount || deal.usdtAmount} USD\`)`,
                `• **Network:** \`${deal.network || 'Not Specified'}\``,
                `• **Method:** \`${deal.paymentMethod || 'P2P Deal'}\``,
                `• **Tx Hash / Proof:** ${deal.txHash ? `\`${deal.txHash}\`` : '_Not logged_'}`,
                `• **Logged By:** ${deal.loggedBy ? `<@${deal.loggedBy}>` : '_Auto-MM_'}`,
                `• **Completed:** ${unixTs ? `<t:${unixTs}:F>` : '_N/A_'}`
            ].join('\n'));

        return await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }
};

export const dealCopyIdButtonHandler = {
    name: 'p2p_deal_copy_id',
    async execute(interaction, client, args) {
        const traderId = args[0];
        const config = await getP2PConfig(interaction.guildId).catch(() => null);
        if (!hasStaffAuditAccess(interaction, config)) {
            return await interaction.reply({
                content: '❌ Only ICN Staff / Admins can use staff quick-copy actions.',
                flags: MessageFlags.Ephemeral
            });
        }

        return await interaction.reply({
            content: `📋 **Trader Discord ID:**\n\`\`\`\n${traderId}\n\`\`\``,
            flags: MessageFlags.Ephemeral
        });
    }
};

export const dealVerifyButtonHandler = {
    name: 'p2p_deal_verify',
    async execute(interaction, client, args) {
        const dealId = args[0];
        const deal = await getP2PDealById(interaction.guildId, dealId);
        if (!deal) {
            return await interaction.reply({
                content: `⚠️ Deal verification record \`${dealId}\` was not found.`,
                flags: MessageFlags.Ephemeral
            });
        }

        const botId = client?.user?.id;
        const maskedParty = (id) => (id === 'server' || id === botId) ? '@USDT MarketPlace' : `\`${id}\``;
        const unixTs = deal.timestamp ? Math.floor(new Date(deal.timestamp).getTime() / 1000) : null;

        const embed = new EmbedBuilder()
            .setTitle(`🛡️ Verified Public Proof — ${deal.dealId}`)
            .setColor('#10B981')
            .setDescription([
                `• **Status:** \`${deal.status || 'Completed'}\` inside Private ICN Escrow Ticket`,
                `• **Direction:** **${deal.dealInfo || 'P2P USDT Deal'}**`,
                `• **Parties:** ${maskedParty(deal.buyerId)} → ${maskedParty(deal.sellerId)}`,
                `• **Settled Volume:** **${deal.usdtAmount} USDT** (≈ \`$${deal.usdAmount || deal.usdtAmount} USD\`)`,
                `• **Verified At:** ${unixTs ? `<t:${unixTs}:F>` : '_Verified_'}`,
                '',
                '*Trader identities are kept private for user security.*'
            ].join('\n'));

        return await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }
};

export default [
    vouchButtonHandler,
    gotoVouchButtonHandler,
    dealAuditButtonHandler,
    dealCopyIdButtonHandler,
    dealVerifyButtonHandler
];
