import { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import {
    getP2PConfig,
    saveP2PConfig,
    getP2PPaymentConfig,
    saveP2PPaymentConfig,
    logDeal,
    buildDealEmbed,
    buildDealComponents,
    getUserP2PStats,
    getGuildP2PStats,
    autoDetectDealFromChannel,
    buildPriceUpdateEmbed,
    buildPriceComponents,
    sendVouchMessagesAndScheduleClose,
    sendTransactionDetailsLog,
    sendTransactionCertificate,
    getCurrentNightSession,
    getBuyPaymentMode,
    BUY_PAYMENT_MODES,
    UPI_ONLINE_MAX_USDT,
    resetDailyOnlineSpent
} from '../../services/p2pService.js';
import { getTicketData, saveTicketData, deleteFromDb } from '../../utils/database.js';
import { successEmbed, infoEmbed } from '../../utils/embeds.js';
import { replyUserError, ErrorTypes } from '../../utils/errorHandler.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { logger } from '../../utils/logger.js';

export default {
    data: new SlashCommandBuilder()
        .setName('p2p')
        .setDescription('P2P USDT transaction deal logging, market prices, and ticket system.')
        .setDMPermission(false)

        // Subcommand: Configure Payment Accounts & Deposit Wallets
        .addSubcommand(subcommand =>
            subcommand
                .setName('payments')
                .setDescription('Configures UPI ID, Bank IMPS, CDM, and Crypto Deposit Wallets for automatic dispatch.')
                .addStringOption(option =>
                    option.setName('profile')
                        .setDescription('Select preset profile to auto-fill (Amit/Nehul)')
                        .setRequired(false)
                        .addChoices(
                            { name: 'Amit', value: 'amit' },
                            { name: 'Nehul', value: 'nehul' }
                        )
                )
                .addStringOption(option =>
                    option.setName('website_url')
                        .setDescription('Website Payment Gateway URL for Buy USDT (<= 300 USDT)')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('upi_id')
                        .setDescription('UPI ID for Buy USDT payments (e.g. name@upi)')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('upi_qr_url')
                        .setDescription('UPI QR Code Image URL')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('imps_account')
                        .setDescription('IMPS Bank Account Number')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('imps_ifsc')
                        .setDescription('IMPS IFSC Code')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('imps_name')
                        .setDescription('IMPS Bank Account Holder Name')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('cdm_account')
                        .setDescription('CDM Cash Deposit Account Number')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('cdm_bank')
                        .setDescription('CDM Bank Name (e.g. State Bank of India)')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('cdm_ifsc')
                        .setDescription('CDM Bank IFSC Code')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('cdm_name')
                        .setDescription('CDM Account Holder Name')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('trc20_wallet')
                        .setDescription('USDT TRC20 Deposit Wallet Address')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('erc20_wallet')
                        .setDescription('USDT ERC20 Deposit Wallet Address')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('bep20_wallet')
                        .setDescription('USDT BEP20 Deposit Wallet Address')
                        .setRequired(false)
                )
        )

        // Subcommand: Post Buy/Sell USDT Ticket Creation Panel
        .addSubcommand(subcommand =>
            subcommand
                .setName('panel')
                .setDescription('Posts an interactive Buy USDT & Sell USDT ticket panel in any channel.')
                .addChannelOption(option =>
                    option.setName('channel')
                        .setDescription('Target channel for ticket panel (e.g. #how-to-buy)')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('title')
                        .setDescription('Custom panel header title')
                        .setRequired(false)
                )
        )

        // Subcommand: Post real-time Market Price Update
        .addSubcommand(subcommand =>
            subcommand
                .setName('price')
                .setDescription('Posts an ultra-professional USDT Buy/Sell market price update.')
                .addNumberOption(option =>
                    option.setName('buy_price')
                        .setDescription('Buy rate per USDT (e.g. 102.5)')
                        .setRequired(true)
                )
                .addNumberOption(option =>
                    option.setName('sell_price')
                        .setDescription('Sell rate per USDT (e.g. 97.5)')
                        .setRequired(true)
                )
                .addStringOption(option =>
                    option.setName('currency')
                        .setDescription('Currency symbol (Default: ₹ INR)')
                        .setRequired(false)
                        .addChoices(
                            { name: '₹ (INR)', value: '₹' },
                            { name: '$ (USD)', value: '$' },
                            { name: '€ (EUR)', value: '€' },
                            { name: '£ (GBP)', value: '£' },
                            { name: '₨ (PKR)', value: '₨' }
                        )
                )
                .addStringOption(option =>
                    option.setName('ping')
                        .setDescription('Ping option for price update message (Default: @everyone)')
                        .setRequired(false)
                        .addChoices(
                            { name: 'None', value: 'none' },
                            { name: '@everyone', value: '@everyone' },
                            { name: '@here', value: '@here' }
                        )
                )
                .addChannelOption(option =>
                    option.setName('channel')
                        .setDescription('Target price channel (e.g. #usdt-price)')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('payment_methods')
                        .setDescription('Custom payment methods (e.g. "UPI • IMPS • GPay • Bank Transfer")')
                        .setRequired(false)
                )
        )

        // Subcommand: Auto-detect & log deal from current channel messages
        .addSubcommand(subcommand =>
            subcommand
                .setName('autolog')
                .setDescription('Auto-detects transaction details from current ticket messages and posts proof.')
                .addUserOption(option =>
                    option.setName('buyer')
                        .setDescription('Override buyer (optional, auto-detected if left empty)')
                        .setRequired(false)
                )
                .addUserOption(option =>
                    option.setName('seller')
                        .setDescription('Override seller (optional, auto-detected if left empty)')
                        .setRequired(false)
                )
        )

        // Subcommand: Log a completed deal
        .addSubcommand(subcommand =>
            subcommand
                .setName('deal')
                .setDescription('Logs a completed P2P transaction and posts proof embed.')
                .addUserOption(option =>
                    option.setName('buyer')
                        .setDescription('The buyer in this P2P transaction')
                        .setRequired(true)
                )
                .addUserOption(option =>
                    option.setName('seller')
                        .setDescription('The seller in this P2P transaction')
                        .setRequired(true)
                )
                .addNumberOption(option =>
                    option.setName('usdt_amount')
                        .setDescription('USDT amount traded (e.g. 75 or 2500)')
                        .setRequired(true)
                )
                .addNumberOption(option =>
                    option.setName('usd_amount')
                        .setDescription('USD value (Optional, defaults to USDT amount if 1:1)')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('tx_hash')
                        .setDescription('Transaction Tx Hash / Explorer URL')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('deal_info')
                        .setDescription('Deal description (e.g., "3x mbk wallet", "USDT to INR")')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('status')
                        .setDescription('Transaction status')
                        .setRequired(false)
                        .addChoices(
                            { name: 'Completed', value: 'Completed' },
                            { name: 'In Progress', value: 'In Progress' },
                            { name: 'Refunded', value: 'Refunded' }
                        )
                )
                .addChannelOption(option =>
                    option.setName('channel')
                        .setDescription('Specific channel to post the proof embed in')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
        )

        // Subcommand: Setup & Configure P2P deal system
        .addSubcommand(subcommand =>
            subcommand
                .setName('setup')
                .setDescription('Configures P2P deal logging channel, vouch channel, and staff roles.')
                .addChannelOption(option =>
                    option.setName('deal_channel')
                        .setDescription('Public channel where successful deal proofs will be posted')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
                .addChannelOption(option =>
                    option.setName('vouch_channel')
                        .setDescription('Channel where user vouches and feedback will be posted')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
                .addChannelOption(option =>
                    option.setName('certificate_channel')
                        .setDescription('Channel where Achievement Award certificates will be posted (e.g. #transactions-certificate)')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
                .addRoleOption(option =>
                    option.setName('staff_role')
                        .setDescription('Middleman / Staff role authorized to log deals')
                        .setRequired(false)
                )
                .addStringOption(option =>
                    option.setName('footer')
                        .setDescription('Custom embed footer text (e.g., "ICN Verified Successful Deal")')
                        .setRequired(false)
                )
                .addIntegerOption(option =>
                    option.setName('min_qty')
                        .setDescription('Minimum USDT buy/sell quantity limit (Default: 50)')
                        .setRequired(false)
                        .setMinValue(1)
                )
        )

        // Subcommand: Generate / Preview Transaction Certificate
        .addSubcommand(subcommand =>
            subcommand
                .setName('certificate')
                .setDescription('Generates and previews an ICN Transaction Achievement Award Certificate.')
                .addUserOption(option =>
                    option.setName('user')
                        .setDescription('Trader to present the certificate to')
                        .setRequired(true)
                )
                .addNumberOption(option =>
                    option.setName('usdt_amount')
                        .setDescription('Transaction USDT volume (e.g. 500)')
                        .setRequired(true)
                )
                .addChannelOption(option =>
                    option.setName('channel')
                        .setDescription('Optional channel to post certificate into (defaults to current channel/preview)')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(false)
                )
        )

        // Subcommand: View trade stats
        .addSubcommand(subcommand =>
            subcommand
                .setName('stats')
                .setDescription('Displays P2P trade statistics for a user or the server.')
                .addUserOption(option =>
                    option.setName('user')
                        .setDescription('User to view P2P trade statistics for')
                        .setRequired(false)
                )
        )

        // Subcommand: View trade history
        .addSubcommand(subcommand =>
            subcommand
                .setName('history')
                .setDescription('View recent P2P deal transaction log history.')
                .addUserOption(option =>
                    option.setName('user')
                        .setDescription('Filter deal history by user')
                        .setRequired(false)
                )
                .addIntegerOption(option =>
                    option.setName('limit')
                        .setDescription('Number of past deals to show (max 10, default 5)')
                        .setRequired(false)
                )
        )
        // Subcommand: Reset User P2P Limits
        .addSubcommand(subcommand =>
            subcommand
                .setName('reset')
                .setDescription("Resets a user's P2P limits (daily ticket count, ban, and timepass count).")
                .addUserOption(option =>
                    option.setName('user')
                        .setDescription('The user to reset P2P limits for')
                        .setRequired(true)
                )
        )
        // Subcommand: Toggle USDT Buy/Sell transactions
        .addSubcommand(subcommand =>
            subcommand
                .setName('toggle')
                .setDescription('Toggles whether USDT Buy/Sell transactions (ticket creation) are enabled.')
                .addStringOption(option =>
                    option.setName('type')
                        .setDescription('Select what to toggle (buy, sell, or both)')
                        .setRequired(true)
                        .addChoices(
                            { name: 'Buy Transactions', value: 'buy' },
                            { name: 'Sell Transactions', value: 'sell' },
                            { name: 'Both (Global)', value: 'both' }
                        )
                )
                .addBooleanOption(option =>
                    option.setName('enabled')
                        .setDescription('Set to True to enable transactions, False to disable.')
                        .setRequired(true)
                )
        )
        // Subcommand: Switch Buy USDT workflow mode (Online Payment + CDM vs UPI + CDM)
        .addSubcommand(subcommand =>
            subcommand
                .setName('buy-mode')
                .setDescription('Switch Buy USDT payment mode between Online Payment + CDM and UPI + CDM.')
                .addStringOption(option =>
                    option.setName('mode')
                        .setDescription('Select active Buy USDT mode (leave empty to view current mode)')
                        .setRequired(false)
                        .addChoices(
                            { name: 'Online Payment + CDM (Website Gateway)', value: 'gateway' },
                            { name: 'UPI + CDM (260 USDT/day limit)', value: 'upi' }
                        )
                )
        ),

    async execute(interaction, guildConfig, client) {
        const subcommand = interaction.options.getSubcommand();

        if (subcommand === 'deal') {
            const deferred = await InteractionHelper.safeDefer(interaction, {});
            if (!deferred) return;
            return await handleDeal(interaction);
        }

        if (subcommand === 'autolog') {
            const deferred = await InteractionHelper.safeDefer(interaction, {});
            if (!deferred) return;
            return await handleAutoLog(interaction);
        }

        if (subcommand === 'price') {
            const deferred = await InteractionHelper.safeDefer(interaction, { flags: MessageFlags.Ephemeral });
            if (!deferred) return;
            return await handlePriceUpdate(interaction);
        }

        if (subcommand === 'panel') {
            const deferred = await InteractionHelper.safeDefer(interaction, { flags: MessageFlags.Ephemeral });
            if (!deferred) return;
            return await handleTicketPanel(interaction);
        }

        if (subcommand === 'payments') {
            const deferred = await InteractionHelper.safeDefer(interaction, { flags: MessageFlags.Ephemeral });
            if (!deferred) return;
            return await handlePaymentConfig(interaction);
        }

        const deferred = await InteractionHelper.safeDefer(interaction, { flags: MessageFlags.Ephemeral });
        if (!deferred) return;

        if (subcommand === 'toggle') {
            return await handleToggle(interaction);
        }

        if (subcommand === 'buy-mode') {
            return await handleBuyMode(interaction);
        }

        if (subcommand === 'setup') {
            return await handleSetup(interaction);
        }

        if (subcommand === 'certificate') {
            return await handleCertificate(interaction);
        }

        if (subcommand === 'stats') {
            return await handleStats(interaction);
        }

        if (subcommand === 'history') {
            return await handleHistory(interaction);
        }

        if (subcommand === 'reset') {
            return await handleReset(interaction);
        }
    }
};

/**
 * Handle payment accounts configuration
 */
async function handlePaymentConfig(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need `Manage Server` permission to configure payment accounts.'
        });
    }

    const profile = interaction.options.getString('profile');
    
    let defaultUpiId = null;
    let defaultTrc20Wallet = null;
    let defaultBep20Wallet = null;
    let defaultImpsAccount = null;
    let defaultImpsIfsc = null;
    let defaultImpsName = null;
    let defaultCdmAccount = null;
    let defaultCdmBank = null;
    let defaultCdmIfsc = null;
    let defaultCdmName = null;

    if (profile === 'amit') {
        defaultUpiId = 'amitsalianjk24-1@okaxis';
        defaultTrc20Wallet = 'TNQvuEjN3ubPq7EQ7tLmrraa7PAq9Uy5Nq';
        defaultBep20Wallet = '0x67DF4D95E8d640D530e3399E580A194E7d7C6901';
        defaultImpsAccount = '45729299372';
        defaultImpsIfsc = 'SBIN0002271';
        defaultImpsName = 'Amit Ashok Salian';
        defaultCdmAccount = '45729299372';
        defaultCdmBank = 'SBI';
        defaultCdmIfsc = 'SBIN0002271';
        defaultCdmName = 'Amit Ashok Salian';
    } else if (profile === 'nehul') {
        defaultUpiId = 'icn2026@ybl';
        defaultTrc20Wallet = 'TNQvuEjN3ubPq7EQ7tLmrraa7PAq9Uy5Nq';
        defaultBep20Wallet = '0x67DF4D95E8d640D530e3399E580A194E7d7C6901';
        defaultImpsAccount = '21250100045036';
        defaultImpsIfsc = 'BARB0UTTAMX';
        defaultImpsName = 'Nehul Gupta';
        defaultCdmAccount = '21250100045036';
        defaultCdmBank = 'Bank of Baroda (BOB)';
        defaultCdmIfsc = 'BARB0UTTAMX';
        defaultCdmName = 'Nehul Gupta';
    }

    const websiteUrl = interaction.options.getString('website_url');
    const upiId = interaction.options.getString('upi_id') ?? defaultUpiId;
    const upiQrUrl = interaction.options.getString('upi_qr_url');
    const impsAccount = interaction.options.getString('imps_account') ?? defaultImpsAccount;
    const impsIfsc = interaction.options.getString('imps_ifsc') ?? defaultImpsIfsc;
    const impsName = interaction.options.getString('imps_name') ?? defaultImpsName;
    const cdmAccount = interaction.options.getString('cdm_account') ?? defaultCdmAccount;
    const cdmBank = interaction.options.getString('cdm_bank') ?? defaultCdmBank;
    const cdmIfsc = interaction.options.getString('cdm_ifsc') ?? defaultCdmIfsc;
    const cdmName = interaction.options.getString('cdm_name') ?? defaultCdmName;
    const trc20Wallet = interaction.options.getString('trc20_wallet') ?? defaultTrc20Wallet;
    const erc20Wallet = interaction.options.getString('erc20_wallet');
    const bep20Wallet = interaction.options.getString('bep20_wallet') ?? defaultBep20Wallet;

    if (websiteUrl !== null && !/^https?:\/\/\S+/i.test(websiteUrl.trim())) {
        return await replyUserError(interaction, {
            type: ErrorTypes.VALIDATION,
            message: 'Please provide a valid `website_url` starting with `http://` or `https://`.'
        });
    }

    const updateObj = {};
    if (websiteUrl !== null) updateObj.websiteUrl = websiteUrl.trim();
    if (upiId !== null) updateObj.upiId = upiId;
    if (upiQrUrl !== null) updateObj.upiQrUrl = upiQrUrl;
    if (impsAccount !== null) updateObj.impsAccount = impsAccount;
    if (impsIfsc !== null) updateObj.impsIfsc = impsIfsc;
    if (impsName !== null) updateObj.impsName = impsName;
    if (cdmAccount !== null) {
        updateObj.cdmAccount = cdmAccount;
        updateObj.cdmAccountNum = cdmAccount;
    }
    if (cdmBank !== null) updateObj.cdmBank = cdmBank;
    if (cdmIfsc !== null) updateObj.cdmIfsc = cdmIfsc;
    if (cdmName !== null) updateObj.cdmName = cdmName;
    if (trc20Wallet !== null) updateObj.trc20Wallet = trc20Wallet;
    if (erc20Wallet !== null) updateObj.erc20Wallet = erc20Wallet;
    if (bep20Wallet !== null) updateObj.bep20Wallet = bep20Wallet;

    if (Object.keys(updateObj).length === 0) {
        const current = await getP2PPaymentConfig(interaction.guildId);
        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                infoEmbed(
                    'P2P Payment & Deposit Wallet Configuration',
                    `**Configured Automated Accounts:**\n` +
                    `• **Payment Website URL (Buy <= 300):** ${current.websiteUrl || 'Not Configured'}\n` +
                    `• **UPI ID (Sell Payout):** \`${current.upiId || 'Not Configured'}\`\n` +
                    (current.impsAccount ? `• **IMPS Bank Account:** \`${current.impsAccount}\` (IFSC: \`${current.impsIfsc}\` - \`${current.impsName}\`)\n` : '') +
                    (current.cdmAccount ? `• **CDM Account:** \`${current.cdmAccount}\` (${current.cdmBank || 'SBI'} - IFSC: \`${current.cdmIfsc || 'N/A'}\` - Name: \`${current.cdmName || 'N/A'}\`)\n` : '') +
                    `• **TRC20 Deposit Wallet:** \`${current.trc20Wallet || 'Not Configured'}\`\n` +
                    (current.erc20Wallet ? `• **ERC20 Deposit Wallet:** \`${current.erc20Wallet}\`\n` : '') +
                    `• **BEP20 Deposit Wallet:** \`${current.bep20Wallet || 'Not Configured'}\`\n\n` +
                    `Use options in \`/p2p payments\` to update any of these details.`
                )
            ]
        });
    }

    await saveP2PPaymentConfig(interaction.guildId, updateObj);

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            successEmbed(
                'Payment Accounts Updated!',
                'Successfully saved your automated payment & deposit wallet details!'
            )
        ]
    });
}

/**
 * Handle Posting P2P Ticket Creation Panel
 */
async function handleTicketPanel(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need `Manage Server` permission to post the P2P ticket panel.'
        });
    }

    const customTitle = interaction.options.getString('title') || '🛒 USDT P2P Trade Portal';
    const channelOverride = interaction.options.getChannel('channel');
    const targetChannel = channelOverride || interaction.channel;

    const channelName = targetChannel.name?.toLowerCase() || '';
    const isBuyChannel = channelName.includes('buy') || channelName.includes('looking-to-buy');
    const isSellChannel = channelName.includes('sell') || channelName.includes('looking-to-sell');

    let panelEmbed, buttonsRow;

    if (isBuyChannel) {
        panelEmbed = new EmbedBuilder()
            .setTitle(customTitle === '🛒 USDT P2P Trade Portal' ? '🟢 Buy USDT - P2P Portal' : customTitle)
            .setDescription(
                `Welcome to **${interaction.guild.name}** USDT Buying Portal!\n\n` +
                `Select an option below to open an instant 1-on-1 Middleman Buy Ticket:\n\n` +
                `• **🟢 Buy with KYC:**\n` +
                `  - **$50 - $499:** **$2** flat fee (BEP20) | **$4** flat fee (TRC20)\n` +
                `  - **$500 - $10000:** **0.5%** fee (+ **$2** for TRC20)\n` +
                `• **🟢 Buy without KYC:**\n` +
                `  - **$50 - $100:** **$2** flat fee (BEP20) | **$4** flat fee (TRC20)\n` +
                `  - **$101 - $500:** **$3** flat fee (BEP20) | **$5** flat fee (TRC20)\n` +
                `  - **$501 - $1200:** **$5** flat fee (BEP20) | **$7** flat fee (TRC20)\n` +
                `  - **$1200 - $10000:** **0.5%** fee (+ **$2** for TRC20)\n\n` +
                `🌐 *Note: TRC20 transfers incur an additional **$2** network fee.*\n` +
                `*🛡️ All trades are 100% protected by ICN Auto-MM Security.*`
            )
            .setColor('#2ECC71')
            .setFooter({ text: `${interaction.guild.name} • Official P2P Buy Portal` });

        buttonsRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('p2p_trade_buy_kyc')
                .setLabel('🟢 Buy with KYC')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId('p2p_trade_buy_nokyc')
                .setLabel('🟢 Buy without KYC')
                .setStyle(ButtonStyle.Primary)
        );
    } else if (isSellChannel) {
        panelEmbed = new EmbedBuilder()
            .setTitle(customTitle === '🛒 USDT P2P Trade Portal' ? '🔴 Sell USDT - P2P Portal' : customTitle)
            .setDescription(
                `Welcome to **${interaction.guild.name}** USDT Selling Portal!\n\n` +
                `Select an option below to open an instant 1-on-1 Middleman Sell Ticket:\n\n` +
                `• **🔴 Sell with KYC:** Full rate payout (Flat **₹100** network fee deducted from payout).\n` +
                `• **🔴 Sell without KYC:** Full rate payout (Flat **₹250** fee deducted from payout).\n\n` +
                `*🛡️ All trades are 100% protected by ICN Auto-MM Security.*`
            )
            .setColor('#E74C3C')
            .setFooter({ text: `${interaction.guild.name} • Official P2P Sell Portal` });

        buttonsRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('p2p_trade_sell_kyc')
                .setLabel('🔴 Sell with KYC')
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId('p2p_trade_sell_nokyc')
                .setLabel('🔴 Sell without KYC')
                .setStyle(ButtonStyle.Primary)
        );
    } else {
        panelEmbed = new EmbedBuilder()
            .setTitle(customTitle)
            .setDescription(
                `Welcome to **${interaction.guild.name}** P2P Exchange Portal!\n\n` +
                `Need to **Buy** or **Sell** USDT securely?\n` +
                `Click one of the buttons below to open a private 1-on-1 Middleman Trade Ticket with our verified support team!\n\n` +
                `• **🟢 Buy USDT:** Open ticket to buy USDT via Online Payment / CDM.\n` +
                `• **🔴 Sell USDT:** Open ticket to sell USDT and receive instant payout.\n\n` +
                `*🛡️ All transactions are 100% protected by ICN Auto-MM Security.*`
            )
            .setColor('#FFC107')
            .setFooter({ text: `${interaction.guild.name} • Official P2P Trade System` });

        buttonsRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('p2p_price_buy')
                .setLabel('🟢 Buy USDT')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId('p2p_price_sell')
                .setLabel('🔴 Sell USDT')
                .setStyle(ButtonStyle.Danger)
        );
    }

    try {
        await targetChannel.send({
            embeds: [panelEmbed],
            components: [buttonsRow]
        });
    } catch (err) {
        logger.error('Failed to post ticket panel:', err);
        return await replyUserError(interaction, {
            type: ErrorTypes.DISCORD_API,
            message: `Failed to post panel in <#${targetChannel.id}>.`
        });
    }

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            successEmbed(
                'P2P Ticket Panel Posted!',
                `The interactive **Buy USDT & Sell USDT** Ticket Panel has been published to <#${targetChannel.id}>!`
            )
        ]
    });
}

/**
 * Handle posting Market Price Update
 */
async function handlePriceUpdate(interaction) {
    const config = await getP2PConfig(interaction.guildId);

    const hasManageGuild = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || false;
    const hasStaffRole = config.staffRoleId && interaction.member
        ? (interaction.member.roles?.cache?.has ? interaction.member.roles.cache.has(config.staffRoleId) : Array.isArray(interaction.member.roles) && interaction.member.roles.includes(config.staffRoleId))
        : false;

    if (!hasManageGuild && !hasStaffRole) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need permission to post price updates.'
        });
    }

    const buyPrice = interaction.options.getNumber('buy_price');
    const sellPrice = interaction.options.getNumber('sell_price');
    const symbol = interaction.options.getString('currency') || '₹';
    const pingOption = interaction.options.getString('ping') || '@everyone';
    const channelOverride = interaction.options.getChannel('channel');
    const paymentMethods = interaction.options.getString('payment_methods');

    // Update config cache for prices so bot remembers them
    config.lastBuyPrice = buyPrice;
    config.lastSellPrice = sellPrice;
    await saveP2PConfig(interaction.guildId, config).catch(() => null);

    const targetChannel = channelOverride || (config.priceChannelId ? interaction.guild.channels.cache.get(config.priceChannelId) : interaction.channel);

    if (!targetChannel) {
        return await replyUserError(interaction, {
            type: ErrorTypes.VALIDATION,
            message: 'Target price channel was not found.'
        });
    }

    const priceEmbed = buildPriceUpdateEmbed({
        buyPrice,
        sellPrice,
        symbol,
        paymentMethods
    }, interaction.guild.name || 'ICN Network');

    const { resolveP2PChannels } = await import('../../services/p2pService.js');
    const p2pChannels = resolveP2PChannels(interaction.guild);
    const componentsRow = buildPriceComponents(
        config.vouchChannelId,
        interaction.guildId,
        p2pChannels.buyChannelId,
        p2pChannels.sellChannelId
    );

    let contentPayload = {};
    if (pingOption === '@everyone') {
        contentPayload.content = '@everyone';
    } else if (pingOption === '@here') {
        contentPayload.content = '@here';
    }

    try {
        await targetChannel.send({
            ...contentPayload,
            embeds: [priceEmbed],
            components: [componentsRow]
        });
    } catch (err) {
        logger.error('Failed to post price update embed', { error: err.message, channelId: targetChannel.id });
        return await replyUserError(interaction, {
            type: ErrorTypes.DISCORD_API,
            message: `Failed to post price update in <#${targetChannel.id}>.`
        });
    }

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            successEmbed(
                'Market Price Update Published!',
                `The live USDT Market Price Update has been posted to <#${targetChannel.id}>!\n\n` +
                `• **Buy Rate:** ${symbol} ${buyPrice}\n` +
                `• **Sell Rate:** ${symbol} ${sellPrice}\n` +
                `• **Ping:** \`${pingOption}\``
            )
        ]
    });
}

/**
 * Handle Auto-Detection of P2P Deal from Channel Messages
 */
async function handleAutoLog(interaction) {
    const config = await getP2PConfig(interaction.guildId);

    const hasManageGuild = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || false;
    const hasStaffRole = config.staffRoleId && interaction.member
        ? (interaction.member.roles?.cache?.has ? interaction.member.roles.cache.has(config.staffRoleId) : Array.isArray(interaction.member.roles) && interaction.member.roles.includes(config.staffRoleId))
        : false;

    if (!hasManageGuild && !hasStaffRole) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need permission to run auto-log.'
        });
    }

    const detected = await autoDetectDealFromChannel(interaction.channel, interaction.guildId);

    const overrideBuyer = interaction.options.getUser('buyer');
    const overrideSeller = interaction.options.getUser('seller');

    const buyerId = overrideBuyer ? overrideBuyer.id : (detected.buyerId || interaction.user.id);
    const sellerId = overrideSeller ? overrideSeller.id : (detected.sellerId || interaction.user.id);

    const targetChannel = config.dealChannelId ? interaction.guild.channels.cache.get(config.dealChannelId) : interaction.channel;

    const buyerMember = interaction.guild.members.cache.get(buyerId);
    let buyerName = buyerMember?.displayName;
    if (!buyerName) {
        const buyerUser = interaction.guild.client.users.cache.get(buyerId);
        buyerName = buyerUser?.displayName || buyerUser?.username || buyerId;
    }

    const sellerMember = interaction.guild.members.cache.get(sellerId);
    let sellerName = sellerMember?.displayName;
    if (!sellerName) {
        const sellerUser = interaction.guild.client.users.cache.get(sellerId);
        sellerName = sellerUser?.displayName || sellerUser?.username || sellerId;
    }

    const dealRecord = await logDeal(interaction.guildId, {
        buyerId,
        sellerId,
        buyerName,
        sellerName,
        usdtAmount: detected.usdtAmount,
        usdAmount: detected.usdAmount,
        txHash: detected.txHash,
        dealInfo: detected.dealInfo,
        paymentMethod: detected.paymentMethod,
        isBuy: !detected.isSell,
        status: 'Completed',
        loggedBy: interaction.user.id
    });

    const ticketData = await getTicketData(interaction.guildId, interaction.channel.id).catch(() => null);
    if (ticketData) {
        ticketData.dealCompleted = true;
        await saveTicketData(interaction.guildId, interaction.channel.id, ticketData).catch(() => null);
    }

    try {
        const { updateP2PCounters } = await import('../../services/serverstatsService.js');
        await updateP2PCounters(interaction.client, interaction.guild);
    } catch (err) {
        logger.error('Error triggering P2P counters update:', err);
    }

    const channelName = interaction.channel.name?.toLowerCase() || '';
    const isTicket = channelName.includes('ticket') || channelName.startsWith('buy-') || channelName.startsWith('sell-') || channelName.startsWith('p2p-');
    if (isTicket) {
        await sendVouchMessagesAndScheduleClose(interaction.channel, dealRecord).catch(() => null);
    }

    const dealEmbed = buildDealEmbed(dealRecord, config, null, interaction.guild);

    // Post to transaction-details if it exists
    await sendTransactionDetailsLog(interaction.guild, dealRecord).catch(() => null);

    // Post to transactions-certificate if it exists
    await sendTransactionCertificate(interaction.guild, dealRecord).catch(() => null);

    if (targetChannel && targetChannel.id !== interaction.channel?.id) {
        const sentMsg = await targetChannel.send({
            embeds: [dealEmbed]
        });
        dealRecord.messageId = sentMsg.id;
        dealRecord.channelId = targetChannel.id;

        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                successEmbed(
                    'Auto-Log Successful!',
                    `Auto-scanned ticket channel and published permanent deal proof to <#${targetChannel.id}>!`
                )
            ]
        });
    } else {
        const componentsRow = buildDealComponents(config.vouchChannelId, dealRecord.dealId);
        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [dealEmbed],
            components: [componentsRow]
        });
    }
}

/**
 * Handle P2P setup configuration
 */
async function handleSetup(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need the `Manage Server` permission to configure P2P system settings.'
        });
    }

    const dealChannel = interaction.options.getChannel('deal_channel');
    const vouchChannel = interaction.options.getChannel('vouch_channel');
    const certChannel = interaction.options.getChannel('certificate_channel');
    const staffRole = interaction.options.getRole('staff_role');
    const footerText = interaction.options.getString('footer');
    const minQty = interaction.options.getInteger('min_qty');

    const updateObj = {};
    if (dealChannel) updateObj.dealChannelId = dealChannel.id;
    if (vouchChannel) updateObj.vouchChannelId = vouchChannel.id;
    if (certChannel) updateObj.certificateChannelId = certChannel.id;
    if (staffRole) updateObj.staffRoleId = staffRole.id;
    if (footerText) updateObj.footerText = footerText;
    if (minQty !== null) updateObj.minTradeAmount = minQty;

    if (Object.keys(updateObj).length === 0) {
        const currentConfig = await getP2PConfig(interaction.guildId);
        const dealChanStr = currentConfig.dealChannelId ? `<#${currentConfig.dealChannelId}>` : 'Not Set';
        const vouchChanStr = currentConfig.vouchChannelId ? `<#${currentConfig.vouchChannelId}>` : 'Not Set';
        const certChanStr = currentConfig.certificateChannelId ? `<#${currentConfig.certificateChannelId}>` : 'Auto-detect (`#transactions-certificate`)';
        const staffRoleStr = currentConfig.staffRoleId ? `<@&${currentConfig.staffRoleId}>` : 'None (Admins Only)';
        const minTradeLimit = currentConfig.minTradeAmount !== undefined ? currentConfig.minTradeAmount : 50;
        let statusStr = '';
        if (currentConfig.disabled) {
            statusStr = '🔴 Disabled (Global)';
        } else {
            const buyStatus = currentConfig.buyDisabled ? '🔴 Buy: Disabled' : '🟢 Buy: Enabled';
            const sellStatus = currentConfig.sellDisabled ? '🔴 Sell: Disabled' : '🟢 Sell: Enabled';
            statusStr = `${buyStatus} | ${sellStatus}`;
        }

        const activeBuyMode = getBuyPaymentMode(currentConfig);
        const buyModeStr = activeBuyMode === BUY_PAYMENT_MODES.UPI
            ? `📱 UPI + CDM (${UPI_ONLINE_MAX_USDT} USDT/day limit)`
            : '💳 Online Payment + CDM (Website Gateway)';

        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                infoEmbed(
                    'P2P System Configuration',
                    `**Current Settings:**\n` +
                    `• **Transactions Status:** ${statusStr}\n` +
                    `• **Active Buy Mode:** ${buyModeStr}\n` +
                    `• **Deal Log Channel:** ${dealChanStr}\n` +
                    `• **Vouch Channel:** ${vouchChanStr}\n` +
                    `• **Certificate Channel:** ${certChanStr}\n` +
                    `• **Staff / Middleman Role:** ${staffRoleStr}\n` +
                    `• **Minimum Quantity Limit:** \`${minTradeLimit} USDT\`\n` +
                    `• **Footer Label:** \`${currentConfig.footerText}\`_\n\n` +
                    `Use options in \`/p2p setup\` to update these settings.`
                )
            ]
        });
    }

    await saveP2PConfig(interaction.guildId, updateObj);

    const changes = [];
    if (dealChannel) changes.push(`• **Deal Log Channel:** <#${dealChannel.id}>`);
    if (vouchChannel) changes.push(`• **Vouch Channel:** <#${vouchChannel.id}>`);
    if (certChannel) changes.push(`• **Certificate Channel:** <#${certChannel.id}>`);
    if (staffRole) changes.push(`• **Staff Role:** <@&${staffRole.id}>`);
    if (footerText) changes.push(`• **Footer Label:** \`${footerText}\``);
    if (minQty !== null) changes.push(`• **Minimum Quantity Limit:** \`${minQty} USDT\``);

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            successEmbed(
                'P2P Setup Updated',
                `Successfully updated P2P settings for this server:\n\n${changes.join('\n')}`
            )
        ]
    });
}

/**
 * Handle logging a completed P2P transaction deal
 */
async function handleDeal(interaction) {
    const config = await getP2PConfig(interaction.guildId);

    const hasManageGuild = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || false;
    const hasStaffRole = config.staffRoleId && interaction.member
        ? (interaction.member.roles?.cache?.has ? interaction.member.roles.cache.has(config.staffRoleId) : Array.isArray(interaction.member.roles) && interaction.member.roles.includes(config.staffRoleId))
        : false;

    if (!hasManageGuild && !hasStaffRole) {
        const requiredMsg = config.staffRoleId
            ? `You need the <@&${config.staffRoleId}> role or \`Manage Server\` permission to log deals.`
            : 'You need the `Manage Server` permission to log P2P deals. (Or configure a staff role using `/p2p setup`).';

        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: requiredMsg
        });
    }

    const buyer = interaction.options.getUser('buyer');
    const seller = interaction.options.getUser('seller');
    const usdtAmount = interaction.options.getNumber('usdt_amount');
    const usdAmount = interaction.options.getNumber('usd_amount') || usdtAmount;
    const txHash = interaction.options.getString('tx_hash');
    const dealInfo = interaction.options.getString('deal_info');
    const status = interaction.options.getString('status') || 'Completed';
    const channelOverride = interaction.options.getChannel('channel');

    const targetChannel = channelOverride || (config.dealChannelId ? interaction.guild.channels.cache.get(config.dealChannelId) : interaction.channel);

    if (!targetChannel) {
        return await replyUserError(interaction, {
            type: ErrorTypes.VALIDATION,
            message: 'Target deal logging channel was not found. Please specify a channel option or configure one via `/p2p setup`.'
        });
    }

    const buyerMember = interaction.guild.members.cache.get(buyer.id);
    const sellerMember = interaction.guild.members.cache.get(seller.id);
    const buyerName = buyerMember?.displayName || buyer.displayName || buyer.username;
    const sellerName = sellerMember?.displayName || seller.displayName || seller.username;

    let manualPaymentMethod = null;
    const ticketDataBefore = await getTicketData(interaction.guildId, interaction.channel.id).catch(() => null);
    if (ticketDataBefore?.p2pTrade?.paymentMethod) {
        manualPaymentMethod = ticketDataBefore.p2pTrade.paymentMethod.toUpperCase();
    } else if (ticketDataBefore?.reason) {
        const methodMatch = ticketDataBefore.reason.match(/via\s+(Online Payment|UPI|IMPS|CDM)/i);
        if (methodMatch) manualPaymentMethod = methodMatch[1].toUpperCase();
    }

    const dealRecord = await logDeal(interaction.guildId, {
        buyerId: buyer.id,
        sellerId: seller.id,
        buyerName,
        sellerName,
        usdtAmount,
        usdAmount,
        txHash,
        dealInfo,
        paymentMethod: manualPaymentMethod,
        status,
        loggedBy: interaction.user.id
    });

    const ticketData = await getTicketData(interaction.guildId, interaction.channel.id).catch(() => null);
    if (ticketData) {
        ticketData.dealCompleted = true;
        await saveTicketData(interaction.guildId, interaction.channel.id, ticketData).catch(() => null);
    }

    try {
        const { updateP2PCounters } = await import('../../services/serverstatsService.js');
        await updateP2PCounters(interaction.client, interaction.guild);
    } catch (err) {
        logger.error('Error triggering P2P counters update:', err);
    }

    const dealEmbed = buildDealEmbed(dealRecord, config, null, interaction.guild);

    // Post to transaction-details if it exists
    await sendTransactionDetailsLog(interaction.guild, dealRecord).catch(() => null);

    // Post to transactions-certificate if it exists
    await sendTransactionCertificate(interaction.guild, dealRecord).catch(() => null);

    const name = interaction.channel?.name?.toLowerCase() || '';
    const isTicket = name.includes('ticket') || name.startsWith('buy-') || name.startsWith('sell-') || name.startsWith('p2p-');
    if (isTicket) {
        await sendVouchMessagesAndScheduleClose(interaction.channel, dealRecord).catch(() => null);
    }

    if (targetChannel.id !== interaction.channel?.id) {
        let sentMsg;
        try {
            sentMsg = await targetChannel.send({
                embeds: [dealEmbed]
            });
            dealRecord.messageId = sentMsg.id;
            dealRecord.channelId = targetChannel.id;
        } catch (err) {
            logger.error('Failed to post P2P deal embed to target channel', { error: err.message, channelId: targetChannel.id });
            return await replyUserError(interaction, {
                type: ErrorTypes.DISCORD_API,
                message: `Failed to post the transaction embed in <#${targetChannel.id}>. Make sure the bot has permission to Send Messages and Embed Links.`
            });
        }

        if (!isTicket && interaction.channel) {
            const successEmbedObj = new EmbedBuilder()
                .setTitle('🎉 Transaction Complete')
                .setDescription(
                    `Thank you for trading with **ICN**! 🎉\n\n` +
                    `The trade of **${dealRecord.usdtAmount} USDT** has been marked as complete and logged.\n` +
                    `Please click the button below to **Submit Vouch / Feedback** about your experience.`
                )
                .setColor('#2ECC71')
                .setTimestamp();

            const ticketComponents = new ActionRowBuilder();
            ticketComponents.addComponents(
                new ButtonBuilder()
                    .setCustomId(`p2p_vouch_btn:${dealRecord.dealId}`)
                    .setLabel('⭐ Submit Vouch / Feedback')
                    .setStyle(ButtonStyle.Primary)
            );

            await interaction.channel.send({
                embeds: [successEmbedObj],
                components: [ticketComponents]
            }).catch(() => null);
        }

        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                successEmbed(
                    'Transaction Proof Published!',
                    `The permanent transaction proof embed has been posted in <#${targetChannel.id}>.`
                )
            ]
        });
    } else {
        const componentsRow = buildDealComponents(config.vouchChannelId, dealRecord.dealId);
        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [dealEmbed],
            components: [componentsRow]
        });
    }
}

/**
 * Handle P2P stats display
 */
async function handleStats(interaction) {
    const targetUser = interaction.options.getUser('user');

    if (targetUser) {
        const stats = await getUserP2PStats(interaction.guildId, targetUser.id);
        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                infoEmbed(
                    `P2P Trade Stats for ${targetUser.username}`,
                    `• **Completed Deals:** \`${stats.completedDeals}\` / \`${stats.totalDeals}\` total\n` +
                    `• **Total USDT Volume:** \`${stats.totalUsdtVolume.toLocaleString('en-US', { minimumFractionDigits: 2 })} USDT\`\n` +
                    `• **Last Trade:** ${stats.lastDealTimestamp ? `<t:${Math.floor(new Date(stats.lastDealTimestamp).getTime() / 1000)}:R>` : 'Never'}`
                )
            ]
        });
    } else {
        const guildStats = await getGuildP2PStats(interaction.guildId);
        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                infoEmbed(
                    `Server P2P Statistics`,
                    `• **Total Completed Deals:** \`${guildStats.completedDeals}\` deals\n` +
                    `• **Total P2P Volume Processed:** \`${guildStats.totalUsdtVolume.toLocaleString('en-US', { minimumFractionDigits: 2 })} USDT\`\n\n` +
                    `*P2P transactions logged via TitanBot Middleman system.*`
                )
            ]
        });
    }
}

/**
 * Handle P2P history display
 */
async function handleHistory(interaction) {
    const targetUser = interaction.options.getUser('user');
    const limit = Math.min(interaction.options.getInteger('limit') || 5, 10);

    const dealsKey = getP2PDealsKey(interaction.guildId);
    const rawDeals = await getFromDb(dealsKey, []);
    let deals = Array.isArray(rawDeals) ? rawDeals : [];

    if (targetUser) {
        deals = deals.filter(d => d.buyerId === targetUser.id || d.sellerId === targetUser.id);
    }

    if (deals.length === 0) {
        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [infoEmbed('No Deals Found', 'No transaction deals have been recorded yet.')]
        });
    }

    const recentDeals = deals.slice(-limit).reverse();
    const lines = recentDeals.map(d => {
        const timeStr = `<t:${Math.floor(new Date(d.timestamp).getTime() / 1000)}:d>`;
        return `• \`${d.dealId}\` | <@${d.buyerId}> & <@${d.sellerId}> | **${d.usdtAmount} USDT** ($${d.usdAmount}) | \`${d.status}\` (${timeStr})`;
    });

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            infoEmbed(
                targetUser ? `P2P Deal History for ${targetUser.username}` : 'Recent Server P2P Deals',
                lines.join('\n\n')
            )
        ]
    });
}

/**
 * Resets P2P limits and active bans for a specific user.
 */
async function handleReset(interaction) {
    const config = await getP2PConfig(interaction.guildId);

    // Permission check: Only staff or admins can reset P2P limits
    const hasManageGuild = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || false;
    const hasStaffRole = config.staffRoleId && interaction.member
        ? (interaction.member.roles?.cache?.has ? interaction.member.roles.cache.has(config.staffRoleId) : Array.isArray(interaction.member.roles) && interaction.member.roles.includes(config.staffRoleId))
        : false;

    if (!hasManageGuild && !hasStaffRole) {
        const requiredMsg = config.staffRoleId
            ? `You need the <@&${config.staffRoleId}> role or \`Manage Server\` permission to reset P2P limits.`
            : 'You need the `Manage Server` permission to reset P2P limits.';
        return await replyUserError(interaction, { type: ErrorTypes.PERMISSION, message: requiredMsg });
    }

    const targetUser = interaction.options.getUser('user');
    const today = new Date().toISOString().split('T')[0];

    const dailyTicketsKey = `guild:${interaction.guildId}:p2p:daily_tickets:${targetUser.id}:${today}`;
    const timepassKey = `guild:${interaction.guildId}:p2p:timepass_count:${targetUser.id}`;
    const banKey = `guild:${interaction.guildId}:p2p:ban_until:${targetUser.id}`;

    await deleteFromDb(dailyTicketsKey).catch(() => null);
    await deleteFromDb(timepassKey).catch(() => null);
    await deleteFromDb(banKey).catch(() => null);
    await resetDailyOnlineSpent(interaction.guildId, targetUser.id).catch(() => null);

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            successEmbed(
                'P2P Limits Reset',
                `Successfully cleared P2P limits and restrictions for ${targetUser}.\n\n` +
                `• **Daily Tickets Count:** Reset to \`0\`\n` +
                `• **Daily UPI/IMPS Quota:** Reset to \`0 / ${UPI_ONLINE_MAX_USDT} USDT\`\n` +
                `• **Timepass Count:** Reset to \`0\`\n` +
                `• **P2P Ban Status:** Lifted (if active)`
            )
        ]
    });
}

/**
 * Toggles USDT transactions active/inactive.
 */
async function handleToggle(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need the `Manage Server` permission to toggle P2P transactions.'
        });
    }

    const enabled = interaction.options.getBoolean('enabled');
    const type = interaction.options.getString('type');
    const config = await getP2PConfig(interaction.guildId);

    let statusText = '';
    if (type === 'buy') {
        config.buyDisabled = !enabled;
        if (enabled) config.disabled = false;
        statusText = `USDT **Buy** transactions have been **${enabled ? 'ENABLED' : 'DISABLED'}**.`;
    } else if (type === 'sell') {
        config.sellDisabled = !enabled;
        if (enabled) config.disabled = false;
        statusText = `USDT **Sell** transactions have been **${enabled ? 'ENABLED' : 'DISABLED'}**.`;
    } else { // both
        config.disabled = !enabled;
        config.buyDisabled = !enabled;
        config.sellDisabled = !enabled;
        statusText = `USDT **Buy & Sell** transactions have been **${enabled ? 'ENABLED' : 'DISABLED'}** globally.`;
    }

    const nightSession = getCurrentNightSession();
    if (enabled) {
        // If toggling during night hours (11 PM - 9 AM), activate override for this night session only
        config.nightSessionOverride = nightSession || null;
    } else {
        config.nightSessionOverride = null;
    }

    await saveP2PConfig(interaction.guildId, config);

    const nightNote = nightSession
        ? `\n\n🌙 **Night Hours Status (11 PM - 9 AM IST):** Transactions are **${enabled ? 'ALLOWED (Override Active for this session)' : 'BLOCKED'}**.`
        : `\n\n🌙 **Night Hours (11 PM - 9 AM IST):** Transactions will automatically pause at **11:00 PM IST**.`;

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            successEmbed(
                'P2P Transactions Status Updated',
                `${statusText}${nightNote}\n\n${
                    enabled 
                        ? 'Users can now create tickets for enabled categories normally.' 
                        : 'Users trying to open tickets for disabled categories will receive a notice that transactions are offline.'
                }`
            )
        ]
    });
}

/**
 * Switches Buy USDT workflow between Online Payment + CDM ('gateway') and UPI + CDM ('upi').
 */
async function handleBuyMode(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need the `Manage Server` permission to change the P2P Buy payment mode.'
        });
    }

    const mode = interaction.options.getString('mode');
    const config = await getP2PConfig(interaction.guildId);

    if (!mode) {
        const currentMode = getBuyPaymentMode(config);
        const modeLabel = currentMode === BUY_PAYMENT_MODES.UPI
            ? `📱 **UPI + CDM** (\`${UPI_ONLINE_MAX_USDT} USDT/day\` per-user UPI/IMPS limit; CDM above ${UPI_ONLINE_MAX_USDT} USDT)`
            : '💳 **Online Payment + CDM** (Website Gateway for `50-70`, `100-150`, `160-200`, `201-300` USDT; CDM for other amounts / `301+`)';

        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                infoEmbed(
                    'Current P2P Buy Payment Mode',
                    `**Active Mode:** ${modeLabel}\n\n` +
                    `Use \`/p2p buy-mode mode:...\` to switch between **Online Payment + CDM** and **UPI + CDM**. Sell and CDM workflows remain unchanged.`
                )
            ]
        });
    }

    config.buyPaymentMode = mode === BUY_PAYMENT_MODES.UPI ? BUY_PAYMENT_MODES.UPI : BUY_PAYMENT_MODES.GATEWAY;
    await saveP2PConfig(interaction.guildId, config);

    const isUpiMode = config.buyPaymentMode === BUY_PAYMENT_MODES.UPI;
    const summaryText = isUpiMode
        ? `Buy USDT mode switched to **📱 UPI + CDM**:\n\n` +
          `• **Up to ${UPI_ONLINE_MAX_USDT} USDT/day:** Users can pay via **UPI** (and **IMPS** if configured) or **CDM**.\n` +
          `• **Above ${UPI_ONLINE_MAX_USDT} USDT / Daily Quota Reached:** Automatically routed to **CDM** only.\n` +
          `• **Sell & CDM:** Unchanged.`
        : `Buy USDT mode switched to **💳 Online Payment + CDM**:\n\n` +
          `• **Website Tiers (\`50-70\`, \`100-150\`, \`160-200\`, \`201-300\`):** Users can pay via **Online Payment** (no daily cap) or **CDM**.\n` +
          `• **Outside Tiers / 301+ USDT:** Automatically routed to **CDM** only.\n` +
          `• **Sell & CDM:** Unchanged.`;

    return await InteractionHelper.safeEditReply(interaction, {
        embeds: [
            successEmbed('P2P Buy Mode Updated', summaryText)
        ]
    });
}

/**
 * Handle manual Certificate generation & preview
 */
async function handleCertificate(interaction) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return await replyUserError(interaction, {
            type: ErrorTypes.PERMISSION,
            message: 'You need `Manage Server` permission to generate transaction certificates.'
        });
    }

    const targetUser = interaction.options.getUser('user');
    const usdtAmount = interaction.options.getNumber('usdt_amount');
    const channelOverride = interaction.options.getChannel('channel');

    const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    const traderDisplayName = member?.displayName || targetUser.globalName || targetUser.username;

    const { generateTransactionCertificate } = await import('../../utils/transactionCertificateCard.js');
    const attachment = await generateTransactionCertificate({
        traderName: traderDisplayName,
        amount: usdtAmount,
        date: new Date(),
        dealId: `ICN-TX-${Date.now().toString(36).toUpperCase()}`,
        guildName: interaction.guild.name || 'ICN Network'
    });

    if (!attachment) {
        return await replyUserError(interaction, {
            type: ErrorTypes.GENERIC,
            message: 'Failed to generate transaction certificate.'
        });
    }

    if (channelOverride && channelOverride.id !== interaction.channelId) {
        await channelOverride.send({
            files: [attachment]
        });

        return await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                successEmbed(
                    'Certificate Dispatched!',
                    `Achievement Award Certificate for **${traderDisplayName}** ($${usdtAmount} USDT) has been posted in <#${channelOverride.id}>!`
                )
            ]
        });
    } else {
        return await InteractionHelper.safeEditReply(interaction, {
            content: `🏆 **Achievement Award Preview for** <@${targetUser.id}> ($${usdtAmount} USDT)`,
            files: [attachment]
        });
    }
}

