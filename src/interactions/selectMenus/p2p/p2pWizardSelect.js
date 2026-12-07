import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, MessageFlags } from 'discord.js';
import { logger } from '../../../utils/logger.js';
import {
    getP2PConfig,
    getP2PPaymentConfig,
    getBuyPaymentMode,
    BUY_PAYMENT_MODES,
    ONLINE_PAYMENT_METHOD,
    ONLINE_PAYMENT_MAX_USDT,
    UPI_ONLINE_MAX_USDT,
    isOnlinePaymentEligible
} from '../../../services/p2pService.js';

// Export memory store for transient select menu state
export const wizardSelections = new Map();

/**
 * Builds the interaction components with correct defaults set based on user selections.
 */
export function buildWizardComponents(
    tradeType,
    kycType,
    selectedPayment = null,
    selectedNetwork = null,
    config = null,
    amountVal = null,
    dailyOnlineSpent = 0,
    buyPaymentMode = BUY_PAYMENT_MODES.GATEWAY
) {
    const isBuy = tradeType === 'buy';

    let paymentOptions = [];

    if (isBuy) {
        if (buyPaymentMode === BUY_PAYMENT_MODES.UPI) {
            const isOver260 = (amountVal !== null && amountVal > UPI_ONLINE_MAX_USDT);
            const wouldExceedDaily = (amountVal !== null && (dailyOnlineSpent + amountVal > UPI_ONLINE_MAX_USDT));

            if (isOver260 || wouldExceedDaily) {
                paymentOptions = [
                    {
                        label: 'CDM (Cash Deposit Machine)',
                        value: 'CDM',
                        emoji: '🏧',
                        description: isOver260
                            ? `Mandatory for transactions > ${UPI_ONLINE_MAX_USDT} USDT`
                            : `Daily online limit (${UPI_ONLINE_MAX_USDT} USDT) reached`
                    }
                ];
                selectedPayment = 'CDM';
            } else {
                const remainingDaily = Math.max(0, UPI_ONLINE_MAX_USDT - dailyOnlineSpent);
                paymentOptions = [
                    {
                        label: 'UPI',
                        value: 'UPI',
                        emoji: '📱',
                        description: `Daily Limit: ${remainingDaily.toFixed(0)} USDT remaining`
                    },
                ];

                if (!config || config.impsAccount) {
                    paymentOptions.push({
                        label: 'IMPS',
                        value: 'IMPS',
                        emoji: '🏦',
                        description: `Daily Limit: ${remainingDaily.toFixed(0)} USDT remaining`
                    });
                }

                paymentOptions.push({
                    label: 'CDM (Cash Deposit Machine)',
                    value: 'CDM',
                    emoji: '🏧',
                    description: 'Deposit cash via CDM machine (available for all amounts)'
                });
            }
        } else {
            const allowOnline = amountVal === null ? true : isOnlinePaymentEligible(amountVal);

            if (!allowOnline) {
                // Outside the 4 Online Payment variants (e.g. 71-99, 151-159, or > 300): ONLY CDM allowed
                const isOver300 = amountVal > ONLINE_PAYMENT_MAX_USDT;
                paymentOptions = [
                    {
                        label: 'CDM (Cash Deposit Machine)',
                        value: 'CDM',
                        emoji: '🏧',
                        description: isOver300
                            ? `Mandatory for transactions > ${ONLINE_PAYMENT_MAX_USDT} USDT`
                            : 'Online Payment is only for 50-70, 100-150, 160-200, 201-300'
                    }
                ];
                selectedPayment = 'CDM';
            } else {
                // Within one of the 4 Online Payment variants: Both Online Payment and CDM are available
                paymentOptions = [
                    {
                        label: 'Online Payment',
                        value: ONLINE_PAYMENT_METHOD,
                        emoji: '💳',
                        description: `Website payment gateway ($50 - $${ONLINE_PAYMENT_MAX_USDT}, no daily limit)`
                    },
                    {
                        label: 'CDM (Cash Deposit Machine)',
                        value: 'CDM',
                        emoji: '🏧',
                        description: 'Deposit cash via CDM machine (available for all amounts)'
                    }
                ];
            }
        }
    } else {
        // Sell USDT: User chooses payout method
        paymentOptions = [
            { label: 'UPI', value: 'UPI', emoji: '📱' },
        ];

        if (!config || config.impsAccount) {
            paymentOptions.push({ label: 'IMPS', value: 'IMPS', emoji: '🏦' });
        }
    }

    // Set default value if selected
    const paymentOptionsMapped = paymentOptions.map(opt => ({
        ...opt,
        default: opt.value === selectedPayment
    }));

    const paymentMenu = new StringSelectMenuBuilder()
        .setCustomId(`p2p_select_payment:${tradeType}:${kycType}`)
        .setPlaceholder(`Select ${isBuy ? 'Payment' : 'Payout'} Method`)
        .addOptions(paymentOptionsMapped);

    // Network Options
    const networkOptions = isBuy ? [
        { label: 'USDT TRC20 (+$2 Network Fee)', value: 'USDT_TRC20', emoji: '🟢', description: '+$2 network fee applied' },
        { label: 'USDT BEP20 (Standard Fee)', value: 'USDT_BEP20', emoji: '🟡', description: 'Standard fee (no extra network charge)' },
    ] : [
        { label: 'USDT TRC20', value: 'USDT_TRC20', emoji: '🟢' },
        { label: 'USDT BEP20', value: 'USDT_BEP20', emoji: '🟡' },
    ];

    const networkOptionsMapped = networkOptions.map(opt => ({
        ...opt,
        default: opt.value === selectedNetwork
    }));

    const networkMenu = new StringSelectMenuBuilder()
        .setCustomId(`p2p_select_network:${tradeType}:${kycType}`)
        .setPlaceholder('Select Crypto Network')
        .addOptions(networkOptionsMapped);

    // Next + Cancel buttons
    const nextButton = new ButtonBuilder()
        .setCustomId(`p2p_wizard_proceed:${tradeType}:${kycType}`)
        .setLabel('➡️ Next')
        .setStyle(ButtonStyle.Success);

    const cancelButton = new ButtonBuilder()
        .setCustomId('p2p_wizard_cancel')
        .setLabel('❌ Cancel')
        .setStyle(ButtonStyle.Secondary);

    return [
        new ActionRowBuilder().addComponents(paymentMenu),
        new ActionRowBuilder().addComponents(networkMenu),
        new ActionRowBuilder().addComponents(nextButton, cancelButton),
    ];
}

async function rebuildWizardComponents(interaction, tradeType, kycType, existing) {
    const [paymentConfig, p2pConfig] = await Promise.all([
        getP2PPaymentConfig(interaction.guildId),
        existing.buyPaymentMode ? Promise.resolve(null) : getP2PConfig(interaction.guildId),
    ]);
    const buyPaymentMode = existing.buyPaymentMode || getBuyPaymentMode(p2pConfig);
    return buildWizardComponents(
        tradeType,
        kycType,
        existing.paymentMethod,
        existing.network,
        paymentConfig,
        existing.amountVal,
        existing.dailyOnlineSpent || 0,
        buyPaymentMode
    );
}

export const selectPaymentHandler = {
    name: 'p2p_select_payment',
    async execute(interaction, client, args) {
        const tradeType = args[0] || 'buy';
        const kycType = args[1] || 'kyc';
        const paymentMethod = interaction.values[0];

        const key = `${interaction.guildId}:${interaction.user.id}`;
        const existing = wizardSelections.get(key) || {};
        existing.paymentMethod = paymentMethod;
        existing.tradeType = existing.tradeType || tradeType;
        existing.kycType = existing.kycType || kycType;
        wizardSelections.set(key, existing);

        const isBuy = tradeType === 'buy';
        const hasNetwork = !!existing.network;

        // Build status message
        let status = `✅ **${isBuy ? 'Payment' : 'Payout'} Method:** \`${paymentMethod}\`\n`;
        if (hasNetwork) {
            status += `✅ **Crypto Network:** \`${existing.network.replace(/_/g, ' ')}\`\n\n`;
            status += `👉 Both selected! Click **Next** to continue.`;
        } else {
            status += `⬜ **Crypto Network:** Not selected yet\n\n`;
            status += `👉 Now select your **Crypto Network** from the dropdown below.`;
        }

        // Rebuild components to show default selection in select menu
        const updatedComponents = await rebuildWizardComponents(interaction, tradeType, kycType, existing);

        await interaction.update({
            content: status,
            embeds: interaction.message.embeds,
            components: updatedComponents,
        }).catch(() => null);
    }
};

export const selectNetworkHandler = {
    name: 'p2p_select_network',
    async execute(interaction, client, args) {
        const tradeType = args[0] || 'buy';
        const kycType = args[1] || 'kyc';
        const network = interaction.values[0];

        const key = `${interaction.guildId}:${interaction.user.id}`;
        const existing = wizardSelections.get(key) || {};
        existing.network = network;
        existing.tradeType = existing.tradeType || tradeType;
        existing.kycType = existing.kycType || kycType;
        wizardSelections.set(key, existing);

        const isBuy = tradeType === 'buy';
        const hasPayment = !!existing.paymentMethod;

        // Build status message
        let status = '';
        if (hasPayment) {
            status += `✅ **${isBuy ? 'Payment' : 'Payout'} Method:** \`${existing.paymentMethod}\`\n`;
        } else {
            status += `⬜ **${isBuy ? 'Payment' : 'Payout'} Method:** Not selected yet\n`;
        }
        status += `✅ **Crypto Network:** \`${network.replace(/_/g, ' ')}\`\n\n`;

        if (hasPayment) {
            status += `👉 Both selected! Click **Next** to continue.`;
        } else {
            status += `👉 Now select your **${isBuy ? 'Payment' : 'Payout'} Method** from the dropdown above.`;
        }

        // Rebuild components to show default selection in select menu
        const updatedComponents = await rebuildWizardComponents(interaction, tradeType, kycType, existing);

        await interaction.update({
            content: status,
            embeds: interaction.message.embeds,
            components: updatedComponents,
        }).catch(() => null);
    }
};

export default [
    selectPaymentHandler,
    selectNetworkHandler
];
