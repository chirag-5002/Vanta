import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType } from 'discord.js';
import { getFromDb, setInDb, getP2PConfigKey, getP2PDealsKey, getP2PDealKey, getP2PUserStatsKey, getTicketData, saveTicketData } from '../utils/database.js';
import { logger } from '../utils/logger.js';

export const DEFAULT_P2P_CONFIG = {
    dealChannelId: null,
    vouchChannelId: null,
    certificateChannelId: null,
    staffRoleId: null,
    priceChannelId: null,
    titleText: 'Successful Transaction',
    footerText: 'ICN Verified Successful Deal',
    embedColor: '#FFC107', // Amber/Yellow matching reference design
    minTradeAmount: 50,
    disabled: false,
    buyDisabled: false,
    sellDisabled: false,
    manualNightOverride: false,
    nightSessionOverride: null,
    buyPaymentMode: 'gateway', // 'gateway' (Online Payment + CDM) | 'upi' (UPI/IMPS 260/day + CDM)
};

export const DEFAULT_PAYMENT_CONFIG = {
    websiteUrl: 'https://byteorbit.store/',
    upiId: 'amitsalianjk24-1@okaxis',
    upiQrUrl: null,
    impsAccount: '45729299372',
    impsIfsc: 'SBIN0002271',
    impsName: 'Amit Ashok Salian',
    cdmAccount: '45729299372',
    cdmBank: 'SBI',
    cdmAccountNum: '45729299372',
    cdmIfsc: 'SBIN0002271',
    cdmName: 'Amit Ashok Salian',
    trc20Wallet: 'TNQvuEjN3ubPq7EQ7tLmrraa7PAq9Uy5Nq',
    erc20Wallet: null,
    bep20Wallet: '0x67DF4D95E8d640D530e3399E580A194E7d7C6901',
};

// In-memory cache for P2P configs (2 min TTL)
const p2pConfigCache = new Map();
const p2pPaymentCache = new Map();
const CACHE_TTL_MS = 2 * 60 * 1000;

/**
 * Retrieves the P2P configuration for a guild with in-memory caching.
 */
export async function getP2PConfig(guildId) {
    if (!guildId) return { ...DEFAULT_P2P_CONFIG };
    const cached = p2pConfigCache.get(guildId);
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
        return { ...DEFAULT_P2P_CONFIG, ...cached.data };
    }
    const key = getP2PConfigKey(guildId);
    const data = await getFromDb(key, {});
    const config = { ...DEFAULT_P2P_CONFIG, ...data };
    p2pConfigCache.set(guildId, { data: config, timestamp: Date.now() });
    return config;
}

/**
 * Saves or updates P2P configuration for a guild.
 */
export async function saveP2PConfig(guildId, newConfig) {
    if (!guildId) return;
    const current = await getP2PConfig(guildId);
    const updated = { ...current, ...newConfig };
    const key = getP2PConfigKey(guildId);
    await setInDb(key, updated);
    p2pConfigCache.set(guildId, { data: updated, timestamp: Date.now() });
    return updated;
}

const OLD_TRC_WALLETS = new Set(['TCpRGdPLdN2bm4aRtTqHpCbEw8Uh2h2rtT', 'T9xICNUSDTTRC20OfficialWalletAddress']);
const OLD_BEP_WALLETS = new Set(['0xB6D7277EDEC09d6C40DE43f5A0C9CD02C66a1452', '0x71C569ICNUSDTBEP20OfficialWalletAddress', '0x71C569ICNUSDTERC20OfficialWalletAddress']);
const OLD_DEMO_UPIS = new Set(['icn@upi', 'innercircle20@ibl', 'icn224@ibl', 'innercircle26@ybl']);
const OLD_DEMO_IMPS = new Set(['998877665544', '4496001700126905', '45396667547']);
const OLD_DEMO_CDM = new Set(['998877665544 (State Bank of India)', '45396667547']);

/**
 * Sanitizes and strips old wallet addresses and demo data from a payment config object.
 */
function sanitizePaymentConfig(config) {
    if (!config) return config;
    if (!config.trc20Wallet || OLD_TRC_WALLETS.has(config.trc20Wallet)) {
        config.trc20Wallet = DEFAULT_PAYMENT_CONFIG.trc20Wallet;
    }
    if (!config.bep20Wallet || OLD_BEP_WALLETS.has(config.bep20Wallet)) {
        config.bep20Wallet = DEFAULT_PAYMENT_CONFIG.bep20Wallet;
    }
    if (OLD_BEP_WALLETS.has(config.erc20Wallet)) {
        config.erc20Wallet = null;
    }
    if (config.upiId === 'innercircle26@ybl') {
        config.upiId = '';
    } else if (!config.upiId || OLD_DEMO_UPIS.has(config.upiId)) {
        config.upiId = DEFAULT_PAYMENT_CONFIG.upiId;
    }
    if (OLD_DEMO_IMPS.has(config.impsAccount) || config.impsAccount === '45396667547' || config.impsIfsc === 'SBIN0001679') {
        config.impsAccount = DEFAULT_PAYMENT_CONFIG.impsAccount;
        config.impsIfsc = DEFAULT_PAYMENT_CONFIG.impsIfsc;
        config.impsName = DEFAULT_PAYMENT_CONFIG.impsName;
    }
    if (OLD_DEMO_CDM.has(config.cdmAccount) || config.cdmAccount === '45396667547' || config.cdmIfsc === 'SBIN0001679') {
        config.cdmAccount = DEFAULT_PAYMENT_CONFIG.cdmAccount;
        config.cdmAccountNum = DEFAULT_PAYMENT_CONFIG.cdmAccountNum;
        config.cdmBank = DEFAULT_PAYMENT_CONFIG.cdmBank;
        config.cdmIfsc = DEFAULT_PAYMENT_CONFIG.cdmIfsc;
        config.cdmName = DEFAULT_PAYMENT_CONFIG.cdmName;
    }
    return config;
}

/**
 * Retrieves payment configuration for a guild with in-memory caching.
 */
export async function getP2PPaymentConfig(guildId) {
    if (!guildId) return { ...DEFAULT_PAYMENT_CONFIG };
    const cached = p2pPaymentCache.get(guildId);
    let data;
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
        data = cached.data;
    } else {
        const key = `guild:${guildId}:p2p:payments`;
        data = await getFromDb(key, {});
    }

    const config = sanitizePaymentConfig({ ...DEFAULT_PAYMENT_CONFIG, ...data });

    // If data in DB had old addresses or demo data, persist sanitized config to DB to erase old history
    if (guildId && (
        OLD_TRC_WALLETS.has(data.trc20Wallet) ||
        OLD_BEP_WALLETS.has(data.bep20Wallet) ||
        OLD_BEP_WALLETS.has(data.erc20Wallet) ||
        OLD_DEMO_UPIS.has(data.upiId) ||
        data.upiId === 'innercircle26@ybl' ||
        OLD_DEMO_IMPS.has(data.impsAccount) ||
        OLD_DEMO_CDM.has(data.cdmAccount) ||
        data.impsAccount === '45396667547' ||
        data.cdmAccount === '45396667547' ||
        data.cdmIfsc === 'SBIN0001679' ||
        data.impsIfsc === 'SBIN0001679'
    )) {
        const key = `guild:${guildId}:p2p:payments`;
        await setInDb(key, config).catch(() => {});
    }

    p2pPaymentCache.set(guildId, { data: config, timestamp: Date.now() });
    return config;
}

/**
 * Saves payment configuration for a guild.
 */
export async function saveP2PPaymentConfig(guildId, newPayments) {
    if (!guildId) return;
    const current = await getP2PPaymentConfig(guildId);
    const updated = sanitizePaymentConfig({ ...current, ...newPayments });
    const key = `guild:${guildId}:p2p:payments`;
    await setInDb(key, updated);
    p2pPaymentCache.set(guildId, { data: updated, timestamp: Date.now() });
    return updated;
}

/**
 * Format currency string nicely with comma separators.
 */
function formatCurrency(amount, symbol = '$', label = 'USD') {
    const num = parseFloat(amount);
    if (isNaN(num)) return `${amount} ${label}`;
    const formatted = num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${symbol}${formatted} ${label}`;
}

/**
 * Formats a transaction hash string into short truncated code or link format.
 */
function formatTxHash(txHash) {
    if (!txHash) return '`N/A`';
    if (txHash.startsWith('http://') || txHash.startsWith('https://')) {
        return `[View Transaction](${txHash})`;
    }
    if (txHash.length > 24) {
        return `\`${txHash.substring(0, 10)}...${txHash.substring(txHash.length - 8)}\``;
    }
    return `\`${txHash}\``;
}

export const ONLINE_PAYMENT_METHOD = 'Online Payment';
export const ONLINE_PAYMENT_MAX_USDT = 300;
export const UPI_ONLINE_MAX_USDT = 260;

export const BUY_PAYMENT_MODES = {
    GATEWAY: 'gateway',
    UPI: 'upi',
};

/**
 * Resolves the active Buy USDT payment mode ('gateway' or 'upi').
 */
export function getBuyPaymentMode(config) {
    return config?.buyPaymentMode === BUY_PAYMENT_MODES.UPI
        ? BUY_PAYMENT_MODES.UPI
        : BUY_PAYMENT_MODES.GATEWAY;
}

export const WEBSITE_PAYMENT_VARIANTS = [
    { number: 1, label: 'Variant 1 (50-70)', rangeText: '50-70', min: 50, max: 70, base: 50 },
    { number: 2, label: 'Variant 2 (100-150)', rangeText: '100-150', min: 100, max: 150, base: 100 },
    { number: 3, label: 'Variant 3 (160-200)', rangeText: '160-200', min: 160, max: 200, base: 160 },
    { number: 4, label: 'Variant 4 (201-300)', rangeText: '201-300', min: 201, max: 300, base: 201 },
];

/**
 * Checks whether a payment method string represents the Online Payment gateway method.
 */
export function isOnlinePaymentMethod(method) {
    const normalized = (method || '').trim().toUpperCase();
    return normalized === 'ONLINE PAYMENT' || normalized === 'ONLINE_PAYMENT';
}

/**
 * Checks whether a Buy USDT amount falls inside one of the 4 supported Online Payment variants.
 */
export function isOnlinePaymentEligible(amountVal) {
    const num = typeof amountVal === 'number' ? amountVal : parseFloat(amountVal);
    if (isNaN(num) || num <= 0 || num > ONLINE_PAYMENT_MAX_USDT) return false;
    return Boolean(resolveWebsiteVariantInfo(num).matchedVariant);
}

/**
 * Maps a requested USDT amount (<= 300) to the corresponding website variant and PAYXX code.
 */
export function resolveWebsiteVariantInfo(requestedUsdt) {
    const num = typeof requestedUsdt === 'number' ? requestedUsdt : parseFloat(requestedUsdt);
    if (isNaN(num) || num <= 0) {
        return {
            matchedVariant: null,
            nearestVariants: WEBSITE_PAYMENT_VARIANTS.slice(0, 2),
            isGapAmount: true,
            isWholeNumber: true,
            payAmount: null,
            payCode: 'PAY<amount>',
        };
    }

    const isWholeNumber = Number.isInteger(num);
    const payAmount = isWholeNumber ? num : Math.round(num);
    const payCode = `PAY${payAmount}`;

    const matchedVariant = WEBSITE_PAYMENT_VARIANTS.find(v => num >= v.min && num <= v.max) || null;

    let nearestVariants = [];
    if (!matchedVariant) {
        if (num > 70 && num < 100) {
            nearestVariants = [WEBSITE_PAYMENT_VARIANTS[0], WEBSITE_PAYMENT_VARIANTS[1]];
        } else if (num > 150 && num < 160) {
            nearestVariants = [WEBSITE_PAYMENT_VARIANTS[1], WEBSITE_PAYMENT_VARIANTS[2]];
        } else if (num < 50) {
            nearestVariants = [WEBSITE_PAYMENT_VARIANTS[0]];
        } else {
            nearestVariants = [WEBSITE_PAYMENT_VARIANTS[3]];
        }
    }

    return {
        matchedVariant,
        nearestVariants,
        isGapAmount: !matchedVariant,
        isWholeNumber,
        payAmount,
        payCode,
    };
}

/**
 * Calculates platform fee and pre-gas receive USDT using the ICN Buy fee structure.
 * TRC20 live network gas is determined dynamically by staff inside the ticket.
 */
export function calculateBuyFees({ amountUsd, isKyc, network = '' }) {
    const amt = Number(amountUsd) || 0;
    const isTrc = /trc/i.test(String(network || ''));

    let baseFee = 0;
    let feeLabel = '';
    if (isKyc) {
        if (amt <= 500) {
            baseFee = 2;
            feeLabel = '$2';
        } else if (amt <= 1200) {
            baseFee = 2.5;
            feeLabel = '$2.50';
        } else {
            baseFee = amt * 0.005;
            feeLabel = '0.5%';
        }
    } else {
        if (amt <= 500) {
            baseFee = 2;
            feeLabel = '$2';
        } else if (amt <= 1200) {
            baseFee = 3.5;
            feeLabel = '$3.50';
        } else {
            baseFee = amt * 0.005;
            feeLabel = '0.5%';
        }
    }

    const receiveUsdt = Math.max(0, amt - baseFee);
    const feeBreakdownText = isTrc
        ? `\`${feeLabel}\` base fee + **Live TRC20 Gas** (Admin will confirm gas inside ticket)`
        : `\`${feeLabel}\` flat fee (BEP20 — $0 gas)`;

    return {
        baseFee,
        feeLabel,
        isTrc,
        hasLiveGas: isTrc,
        receiveUsdt,
        feeBreakdownText,
    };
}

/**
 * Shared description for the #looking-to-buy portal embed (used on startup & /p2p setup-panel).
 * Matches #looking-to-sell styling while expanding embed width cleanly with aligned fee tables.
 */
export function buildBuyPanelDescription(guildName) {
    const header = 'AMOUNT           │ BEP20 ($0 GAS) │ TRC20 (+ GAS)';
    const divider = '─────────────────┼────────────────┼──────────────';

    return (
        `Welcome to **${guildName}** USDT Buying Portal!\n\n` +
        `Select an option below to open an instant 1-on-1 Middleman Buy Ticket:\n\n` +
        `• **🟢 Buy with KYC:**\n` +
        `\`\`\`text\n` +
        `${header}\n` +
        `${divider}\n` +
        `$50 – $500       │ $2.00 Flat     │ $2.00 + Gas\n` +
        `${divider}\n` +
        `$501 – $1,200    │ $2.50 Flat     │ $2.50 + Gas\n` +
        `${divider}\n` +
        `$1,201 – $10,000 │ 0.5% Fee       │ 0.5% + Gas\n` +
        `\`\`\`\n` +
        `• **🟢 Buy without KYC:**\n` +
        `\`\`\`text\n` +
        `${header}\n` +
        `${divider}\n` +
        `$50 – $500       │ $2.00 Flat     │ $2.00 + Gas\n` +
        `${divider}\n` +
        `$501 – $1,200    │ $3.50 Flat     │ $3.50 + Gas\n` +
        `${divider}\n` +
        `$1,201 – $10,000 │ 0.5% Fee       │ 0.5% + Gas\n` +
        `\`\`\`\n` +
        `> ⚠️ **IMPORTANT — TRC20 GAS FEE NOTICE:**\n` +
        `> **TRC20 ALWAYS COSTS EXTRA DUE TO HIGHER NETWORK GAS FEES — CHOOSE BEP20 FOR ZERO EXTRA GAS, OR BE READY TO BEAR LIVE TRC20 GAS FEES (CONFIRMED BY ADMIN IN TICKET).**\n\n` +
        `*🛡️ All trades are 100% protected by ICN Auto-MM Security.*`
    );
}

/**
 * Builds payment instruction embed for BUY tickets based on payment method selected.
 */
export function buildBuyPaymentEmbed(paymentMethod, config = DEFAULT_PAYMENT_CONFIG, totalInr = null, receiveUsdt = null, requestedUsdt = null, networkLabel = '') {
    const method = (paymentMethod || '').trim().toUpperCase();
    const embed = new EmbedBuilder().setColor('#2ECC71');

    const numTotalInr = typeof totalInr === 'number' ? totalInr : parseFloat(totalInr);
    const numReceiveUsdt = typeof receiveUsdt === 'number' ? receiveUsdt : parseFloat(receiveUsdt);
    const isTrc = /trc/i.test(String(networkLabel || ''));
    const amountLine = (!isNaN(numTotalInr) && numTotalInr > 0) ? `💵 **Amount to Pay:** \`₹${numTotalInr.toFixed(2)} INR\`\n` : '';
    const receiveLine = (!isNaN(numReceiveUsdt) && numReceiveUsdt > 0)
        ? (isTrc
            ? `🪙 **Net USDT You Receive:** \`${numReceiveUsdt.toFixed(2)} USDT\` *(minus live TRC20 gas — Admin will confirm exact gas in ticket)*\n\n`
            : `🪙 **Net USDT You Receive:** \`${numReceiveUsdt.toFixed(2)} USDT\`\n\n`)
        : (amountLine ? '\n' : '');
    const headerLine = amountLine + receiveLine;

    if (isOnlinePaymentMethod(method)) {
        const siteUrl = config.websiteUrl || DEFAULT_PAYMENT_CONFIG.websiteUrl;
        const variantInfo = resolveWebsiteVariantInfo(requestedUsdt);
        const variantsSummary = WEBSITE_PAYMENT_VARIANTS.map(v => `\`${v.rangeText}\``).join(' • ');

        let variantInstruction = '';
        if (variantInfo.matchedVariant) {
            const v = variantInfo.matchedVariant;
            const codeExplanation = variantInfo.payAmount !== v.base
                ? `By default this variant sets **$${v.base}**, so enter code **\`${variantInfo.payCode}\`** to pay for your exact **$${variantInfo.payAmount}** order.`
                : `This variant defaults to **$${v.base}** (enter **\`${variantInfo.payCode}\`** if an amount code is prompted).`;

            variantInstruction =
                `2. **Select Variant:** Choose **\`${v.label}\`** on the product page.\n` +
                `3. **Enter Amount Code:** Apply code **\`${variantInfo.payCode}\`** — ${codeExplanation}\n`;
        } else {
            const nearestText = variantInfo.nearestVariants.map(v => `**\`${v.label}\`**`).join(' or ');
            variantInstruction =
                `2. **Select Variant:** Our site offers variants ${variantsSummary}. Since **${requestedUsdt} USDT** sits between tiers, please select ${nearestText} (or ask staff here if you want to adjust to one of the supported tiers).\n` +
                `3. **Enter Amount Code:** Enter **\`${variantInfo.payCode}\`** as your amount code at checkout.\n`;
        }

        const decimalNote = !variantInfo.isWholeNumber
            ? `\n> ℹ️ *Note: Gateway codes use whole USD numbers (rounded to \`${variantInfo.payCode}\`).*\n`
            : '';

        embed.setTitle('💳 Official Online Payment Instructions')
            .setDescription(
                headerLine +
                `Complete your payment securely through our official payment gateway website:\n\n` +
                `🌐 **Payment Website:** ${siteUrl}\n\n` +
                `**Step-by-Step Instructions:**\n` +
                `1. **Sign In:** Open the website link above and **Sign in with Google** *(First time only)*.\n` +
                variantInstruction +
                `4. **Upload Receipt:** Complete the payment and upload a **screenshot of your Order Receipt** right here in this ticket.\n` +
                decimalNote +
                `\n🛡️ *Once verified by our staff, your USDT will be released promptly.*`
            );
    } else if (method === 'UPI') {
        embed.setTitle('💳 Official UPI Payment Details')
            .setDescription(
                headerLine +
                `Please pay the exact amount using the UPI details below:\n\n` +
                `> **UPI ID:** \`${config.upiId}\`\n\n` +
                `📸 **Instruction:** Once payment is complete, please upload your **Payment Screenshot** in this ticket channel.`
            );
        if (config.upiQrUrl) {
            embed.setImage(config.upiQrUrl);
        }
    } else if (method === 'IMPS') {
        embed.setTitle('🏦 Official IMPS Bank Transfer Details')
            .setDescription(
                headerLine +
                `Please transfer the exact amount via IMPS using the bank details below:\n\n` +
                `> **Account Number:** \`${config.impsAccount}\`\n` +
                `> **IFSC Code:** \`${config.impsIfsc}\`\n` +
                `> **Account Name:** \`${config.impsName}\`\n\n` +
                `📸 **Instruction:** Once IMPS transfer is complete, please upload your **Payment Screenshot** in this ticket channel.`
            );
    } else if (method === 'CDM') {
        const bankName = config.cdmBank || 'SBI';
        const accNum = config.cdmAccountNum || config.cdmAccount || '45729299372';
        const holderName = config.cdmName || 'Amit Ashok Salian';
        const ifsc = config.cdmIfsc || 'SBIN0002271';

        embed.setTitle('🏧 Official CDM Cash Deposit Details')
            .setDescription(
                headerLine +
                `Please deposit cash via any **Cash Deposit Machine (CDM)** using the verified bank details below:\n\n` +
                `> 🏦 **Bank Name:** \`${bankName}\`\n` +
                `> 🔢 **Account Number:** \`${accNum}\`\n` +
                `> 👤 **Account Holder Name:** \`${holderName}\`\n` +
                `> 🏛️ **IFSC Code:** \`${ifsc}\`\n\n` +
                `📸 **Instructions:**\n` +
                `1. Visit any nearby CDM machine and deposit the exact cash amount.\n` +
                `2. Once deposit is complete, please upload the **printed CDM receipt photo/screenshot** in this ticket channel.`
            );
    } else {
        embed.setTitle('💳 Official Custom Deposit Instructions')
            .setDescription(
                `Payment method selected: \`${method}\`.\n\n` +
                `A verified Middleman / Support staff will provide custom payment instructions in this ticket shortly.`
            );
    }

    embed.setFooter({ text: 'ICN Payment Security • Verify details before sending' });
    return embed;
}

/**
 * Returns current date string in Asia/Kolkata timezone (YYYY-MM-DD).
 */
export function getKolkataDateString() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

/**
 * Gets the cumulative USDT amount a user has bought via online payments (UPI/IMPS combined) today.
 */
export async function getUserDailyOnlineSpent(guildId, userId) {
    if (!guildId || !userId) return 0;
    const today = getKolkataDateString();
    const key = `guild:${guildId}:p2p:daily_online_spent:${userId}:${today}`;
    const raw = await getFromDb(key, 0);
    const val = typeof raw === 'number' ? raw : parseFloat(raw);
    return isNaN(val) ? 0 : val;
}

/**
 * Records an online buy transaction toward the user's daily online limit (UPI/IMPS).
 */
export async function addDailyOnlineSpent(guildId, userId, amount) {
    if (!guildId || !userId || !amount) return 0;
    const today = getKolkataDateString();
    const key = `guild:${guildId}:p2p:daily_online_spent:${userId}:${today}`;
    const current = await getUserDailyOnlineSpent(guildId, userId);
    const updated = current + parseFloat(amount);
    await setInDb(key, updated);
    return updated;
}

/**
 * Deducts an amount from user's daily online spent (e.g. on trade reversal or adjustment).
 */
export async function deductDailyOnlineSpent(guildId, userId, amount) {
    if (!guildId || !userId || !amount) return 0;
    const today = getKolkataDateString();
    const key = `guild:${guildId}:p2p:daily_online_spent:${userId}:${today}`;
    const current = await getUserDailyOnlineSpent(guildId, userId);
    const updated = Math.max(0, current - parseFloat(amount));
    await setInDb(key, updated);
    return updated;
}

/**
 * Resets a user's daily online quota for today.
 */
export async function resetDailyOnlineSpent(guildId, userId) {
    if (!guildId || !userId) return;
    const today = getKolkataDateString();
    const key = `guild:${guildId}:p2p:daily_online_spent:${userId}:${today}`;
    await setInDb(key, 0);
}

/**
 * Calculates current night session key (e.g. "2026-10-23" for night starting 23:00 on Oct 23 until 09:00 on Oct 24).
 * Returns null if current time is within normal daytime hours (09:00 - 23:00 IST).
 */
export function getCurrentNightSession() {
    const kolkataNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
    const hour = kolkataNow.getHours();
    if (hour >= 23) {
        const y = kolkataNow.getFullYear();
        const m = String(kolkataNow.getMonth() + 1).padStart(2, '0');
        const d = String(kolkataNow.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    } else if (hour < 9) {
        const yesterday = new Date(kolkataNow.getTime() - 24 * 60 * 60 * 1000);
        const y = yesterday.getFullYear();
        const m = String(yesterday.getMonth() + 1).padStart(2, '0');
        const d = String(yesterday.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }
    return null;
}

/**
 * Checks whether the interacting member is a P2P Staff member or Server Admin.
 */
export function isP2PStaffOrAdmin(config, interaction) {
    const hasManageGuild = interaction?.memberPermissions?.has?.(PermissionFlagsBits.ManageGuild) || false;
    const hasAdmin = interaction?.memberPermissions?.has?.(PermissionFlagsBits.Administrator) || false;
    const hasStaffRole = Boolean(
        config?.staffRoleId &&
        interaction?.member &&
        (interaction.member.roles?.cache?.has
            ? interaction.member.roles.cache.has(config.staffRoleId)
            : Array.isArray(interaction.member.roles) && interaction.member.roles.includes(config.staffRoleId))
    );
    return hasManageGuild || hasAdmin || hasStaffRole;
}

/**
 * Checks if transactions are currently restricted due to night hours (11 PM - 9 AM IST).
 * Returns false (allowed) if:
 * 1. It is currently daytime (09:00 - 23:00 IST).
 * 2. Or the interacting user has Staff/Admin permissions (ManageGuild, Administrator, or Staff Role).
 * 3. Or an Admin has manually enabled transactions via /p2p toggle (manualNightOverride or nightSessionOverride).
 */
export function isNightRestricted(config, interaction) {
    const nightSession = getCurrentNightSession();
    if (!nightSession) return false; // Daytime -> not restricted

    // Staff or Admin can always test and operate without being blocked
    if (isP2PStaffOrAdmin(config, interaction)) {
        return false;
    }

    // Allow regular users only if an Admin manually enabled transactions during this specific night session
    if (config?.nightSessionOverride && config.nightSessionOverride === nightSession) {
        return false;
    }

    return true; // Night restricted
}

/**
 * Resolves official deposit wallet address, network key, and display label for SELL tickets.
 */
export function resolveSellWalletDetails(network, config = DEFAULT_PAYMENT_CONFIG) {
    const net = (network || '').toUpperCase();

    if (net.includes('ERC20')) {
        return {
            networkKey: 'ERC20',
            label: 'USDT (ERC20)',
            walletAddress: config.erc20Wallet || null,
        };
    }

    if (net.includes('BEP20')) {
        return {
            networkKey: 'BEP20',
            label: 'USDT (BEP20)',
            walletAddress: config.bep20Wallet || null,
        };
    }

    return {
        networkKey: 'TRC20',
        label: 'USDT (TRC20)',
        walletAddress: config.trc20Wallet || null,
    };
}

/**
 * Builds deposit wallet instruction embed for SELL tickets based on network selected.
 */
export function buildSellPaymentEmbed(network, config = DEFAULT_PAYMENT_CONFIG, amountVal = null, totalInrPayout = null) {
    const embed = new EmbedBuilder().setColor('#E74C3C');
    const { walletAddress, label } = resolveSellWalletDetails(network, config);

    const numAmount = typeof amountVal === 'number' ? amountVal : parseFloat(amountVal);
    const numPayout = typeof totalInrPayout === 'number' ? totalInrPayout : parseFloat(totalInrPayout);
    const amountLine = (!isNaN(numAmount) && numAmount > 0) ? `🪙 **USDT to Deposit:** \`${numAmount.toFixed(2)} USDT\`\n` : '';
    const payoutLine = (!isNaN(numPayout) && numPayout > 0) ? `💵 **Expected Payout:** \`₹${numPayout.toFixed(2)} INR\`\n\n` : '\n';

    embed.setTitle(`📥 Official Deposit Wallet for ${label}`)
        .setDescription(
            amountLine +
            payoutLine +
            `Please transfer your crypto to the official deposit wallet address below:\n\n` +
            `> **Network:** \`${label}\`\n` +
            `**Deposit Address:**\n` +
            `\`\`\`\n${walletAddress || 'Not Configured'}\n\`\`\`\n` +
            `💡 *Tip: Click **📋 Copy Deposit Address** below for instant mobile copying.*\n\n` +
            `📸 **Instruction:** Once sent, please upload your **Transaction Screenshot / Tx Hash link** in this ticket channel.`
        )
        .setFooter({ text: 'ICN Wallet Security • Ensure network matches before sending' });

    return embed;
}

/**
 * Automatically detects `#looking-to-buy` and `#looking-to-sell` channels in a guild
 * and deploys/maintains the Buy (with/without KYC) and Sell (with/without KYC) ticket panels automatically.
 */
export async function autoDeployP2PPanels(guild) {
    if (!guild || !guild.channels) return;

    try {
        const channels = await guild.channels.fetch().catch(() => null);
        if (!channels) return;

        const buyChannel = channels.find(c => c && c.isTextBased() && (
            c.name.includes('looking-to-buy') || c.name.includes('buy-usdt') || c.name === 'buy'
        ));

        const sellChannel = channels.find(c => c && c.isTextBased() && (
            c.name.includes('looking-to-sell') || c.name.includes('sell-usdt') || c.name === 'sell'
        ));

        if (buyChannel) {
            const msgs = await buyChannel.messages.fetch({ limit: 10 }).catch(() => null);
            const botHasNewPanel = msgs && msgs.some(m =>
                m.author.id === guild.client.user.id &&
                m.components.some(row => row.components.some(b => b.customId === 'p2p_trade_buy_kyc')) &&
                m.embeds.some(e =>
                    e.description?.includes('$2.50 Flat') &&
                    e.description?.includes('$3.50 Flat') &&
                    e.description?.includes('BEP20 ($0 GAS)') &&
                    e.description?.includes('BEAR LIVE TRC20 GAS FEES')
                )
            );
            
            if (!botHasNewPanel) {
                if (msgs) {
                    const oldPanels = msgs.filter(m => m.author.id === guild.client.user.id);
                    for (const m of oldPanels.values()) {
                        await m.delete().catch(() => null);
                    }
                }

                const buyEmbed = new EmbedBuilder()
                    .setTitle('🟢 Buy USDT - P2P Portal')
                    .setDescription(buildBuyPanelDescription(guild.name))
                    .setColor('#2ECC71')
                    .setFooter({ text: `${guild.name} • Official P2P Buy Portal` });

                const buyRow = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId('p2p_trade_buy_kyc')
                        .setLabel('🟢 Buy with KYC')
                        .setStyle(ButtonStyle.Success),
                    new ButtonBuilder()
                        .setCustomId('p2p_trade_buy_nokyc')
                        .setLabel('🟢 Buy without KYC')
                        .setStyle(ButtonStyle.Primary)
                );

                await buyChannel.send({ embeds: [buyEmbed], components: [buyRow] }).catch(() => null);
            }
        }

        if (sellChannel) {
            const msgs = await sellChannel.messages.fetch({ limit: 10 }).catch(() => null);
            const botHasNewPanel = msgs && msgs.some(m => m.author.id === guild.client.user.id && m.components.some(row => row.components.some(b => b.customId === 'p2p_trade_sell_kyc')) && m.embeds.some(e => e.description?.includes('₹250') && e.description?.includes('₹100')));

            if (!botHasNewPanel) {
                if (msgs) {
                    const oldPanels = msgs.filter(m => m.author.id === guild.client.user.id);
                    for (const m of oldPanels.values()) {
                        await m.delete().catch(() => null);
                    }
                }

                const sellEmbed = new EmbedBuilder()
                    .setTitle('🔴 Sell USDT - P2P Portal')
                    .setDescription(
                        `Welcome to **${guild.name}** USDT Selling Portal!\n\n` +
                        `Select an option below to open an instant 1-on-1 Middleman Sell Ticket:\n\n` +
                        `• **🔴 Sell with KYC:** Full rate payout (Flat **₹100** network fee deducted from payout).\n` +
                        `• **🔴 Sell without KYC:** Full rate payout (Flat **₹250** fee deducted from payout).\n\n` +
                        `*🛡️ All trades are 100% protected by ICN Auto-MM Security.*`
                    )
                    .setColor('#E74C3C')
                    .setFooter({ text: `${guild.name} • Official P2P Sell Portal` });

                const sellRow = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId('p2p_trade_sell_kyc')
                        .setLabel('🔴 Sell with KYC')
                        .setStyle(ButtonStyle.Danger),
                    new ButtonBuilder()
                        .setCustomId('p2p_trade_sell_nokyc')
                        .setLabel('🔴 Sell without KYC')
                        .setStyle(ButtonStyle.Primary)
                );

                await sellChannel.send({ embeds: [sellEmbed], components: [sellRow] }).catch(() => null);
            }
        }

        // Combined live price/portal channel auto-deployer
        const config = await getP2PConfig(guild.id).catch(() => null);
        const priceChannel = channels.find(c => c && c.isTextBased() && (
            (config && c.id === config.priceChannelId) || c.name.includes('usdt-price') || c.name === 'price'
        ));

        if (priceChannel) {
            const msgs = await priceChannel.messages.fetch({ limit: 10 }).catch(() => null);
            
            // Check if there is already a portal or price update panel deployed by ICN
            const botHasNewPanel = msgs && msgs.some(m => 
                m.author.id === guild.client.user.id && 
                m.embeds.some(e => e.title && (e.title.includes('P2P Portal') || e.title.includes('Market Price Update')))
            );

            if (!botHasNewPanel) {

                const portalEmbed = new EmbedBuilder()
                    .setTitle('⚡ USDT P2P Portal')
                    .setDescription(
                        `Welcome to **${guild.name}** P2P Trading Hub!\n\n` +
                        `🟢 **Buy USDT**    |    🔴 **Sell USDT**`
                    )
                    .setColor('#FFC107')
                    .setFooter({ text: `${guild.name} • Official P2P Hub` });

                const p2pChannels = resolveP2PChannels(guild);
                const portalRow = buildPriceComponents(
                    config?.vouchChannelId, 
                    guild.id, 
                    p2pChannels.buyChannelId, 
                    p2pChannels.sellChannelId
                );

                await priceChannel.send({ embeds: [portalEmbed], components: [portalRow] }).catch(() => null);
            }
        }

    } catch (err) {
        logger.error('Error in autoDeployP2PPanels:', err.message);
    }
}

export function normalizeDealNetwork(raw = '') {
    const text = String(raw || '').trim();
    if (!text) return null;
    if (/bep20|bep-20|\bbep\b|bscscan|bsc/i.test(text)) return 'BEP20';
    if (/trc20|trc-20|\btrc\b|tronscan|tron/i.test(text)) return 'TRC20';
    if (/erc20|erc-20|\berc\b|etherscan/i.test(text)) return 'ERC20';
    return null;
}

/**
 * Automatically scans a ticket channel to detect Buyer, Seller, Amount, Tx Hash, Network, and Deal Info.
 */
export async function autoDetectDealFromChannel(channel, guildId) {
    let buyerId = null;
    let sellerId = null;
    let usdtAmount = null;
    let txHash = null;
    let isSell = false;
    let userCreatorId = null;
    let paymentMethod = null;
    let network = null;

    try {
        const ticketData = await getTicketData(guildId, channel.id).catch(() => null);
        if (ticketData) {
            userCreatorId = ticketData.userId;
            const reason = ticketData.reason || '';
            isSell = reason.toLowerCase().includes('sell');
            
            // Extract exact amount from ticket reason
            const amountMatch = reason.match(/(Buy|Sell)\s+(\d+(\.\d+)?)\s+USDT/i);
            if (amountMatch) {
                usdtAmount = parseFloat(amountMatch[2]);
            }

            if (ticketData.p2pTrade?.paymentMethod) {
                paymentMethod = ticketData.p2pTrade.paymentMethod.toUpperCase();
            } else {
                const methodMatch = reason.match(/via\s+(Online Payment|UPI|IMPS|CDM)/i);
                if (methodMatch) paymentMethod = methodMatch[1].toUpperCase();
            }

            network = normalizeDealNetwork(ticketData.p2pTrade?.networkLabel) || normalizeDealNetwork(reason);
        } else {
            const channelName = channel.name?.toLowerCase() || '';
            isSell = channelName.includes('sell');
        }

        const messages = await channel.messages.fetch({ limit: 50 }).catch(() => null);

        if (messages && messages.size > 0) {
            const msgArray = Array.from(messages.values()).reverse();

            const humanMentionIds = new Set();
            for (const msg of msgArray) {
                if (!msg.author.bot) {
                    humanMentionIds.add(msg.author.id);
                }
                msg.mentions.users.forEach(u => {
                    if (!u.bot) humanMentionIds.add(u.id);
                });
            }

            const humanList = Array.from(humanMentionIds);
            if (!userCreatorId && humanList.length > 0) {
                userCreatorId = humanList[0];
            }

            const txRegex = /(0x[a-fA-F0-9]{64})|(https?:\/\/(bscscan|etherscan|tronscan|solscan)[^\s]+)/i;
            const amountRegex = /(\b\d+(\.\d+)?\b)\s*(usdt|usd|\$)/i;
            const altAmountRegex = /(amount|total|price|paid|sent)[:\s]*\$?(\d+(\.\d+)?)/i;

            for (const msg of msgArray) {
                const embedText = msg.embeds?.map(e => `${e.title || ''} ${e.description || ''}`).join(' ') || '';
                if (!network) {
                    network = normalizeDealNetwork(`${msg.content || ''} ${embedText}`);
                }

                if (msg.author.bot) continue;

                const text = msg.content || '';

                if (!txHash) {
                    const txMatch = text.match(txRegex);
                    if (txMatch) {
                        txHash = txMatch[1] || txMatch[2];
                    }
                }

                if (!usdtAmount) {
                    const amtMatch = text.match(amountRegex) || text.match(altAmountRegex);
                    if (amtMatch) {
                        const parsed = parseFloat(amtMatch[1] || amtMatch[2]);
                        if (!isNaN(parsed) && parsed > 0) {
                            usdtAmount = parsed;
                        }
                    }
                }
            }
        }
    } catch (err) {
        logger.error('Error auto-detecting deal info from channel:', { error: err.message, channelId: channel.id });
    }

    if (!network && txHash) {
        network = normalizeDealNetwork(txHash);
    }

    const botId = channel.client.user.id;
    buyerId = isSell ? botId : userCreatorId;
    sellerId = isSell ? userCreatorId : botId;

    const config = await getP2PConfig(channel.guild?.id).catch(() => null);
    const minLimit = config?.minTradeAmount !== undefined ? config.minTradeAmount : 50;

    return {
        buyerId,
        sellerId,
        usdtAmount: usdtAmount || minLimit,
        usdAmount: usdtAmount || minLimit,
        txHash: txHash || null,
        dealInfo: isSell ? 'SELL USDT DEAL' : 'BUY USDT DEAL',
        paymentMethod: paymentMethod || (isSell ? 'UPI' : ONLINE_PAYMENT_METHOD),
        network,
        isSell
    };
}

/**
 * Automatically scans a ticket channel, logs the deal, and posts the permanent embed.
 */
export async function autoDetectAndPublishDeal(channel, guildId, executorId = null) {
    // Prevent duplicate logs using client memory
    if (!channel.client.loggedDeals) {
        channel.client.loggedDeals = new Set();
    }
    if (channel.client.loggedDeals.has(channel.id)) {
        return null;
    }
    channel.client.loggedDeals.add(channel.id);

    const config = await getP2PConfig(guildId);
    
    const detected = await autoDetectDealFromChannel(channel, guildId);
    
    let targetChannel = null;
    if (config.dealChannelId) {
        targetChannel = channel.guild.channels.cache.get(config.dealChannelId) || 
                        await channel.guild.channels.fetch(config.dealChannelId).catch(() => null);
    }
    if (!targetChannel) {
        const guildChannels = await channel.guild.channels.fetch().catch(() => null) || channel.guild.channels.cache;
        if (guildChannels) {
            // Priority 1: Exact match for completed-transactions
            targetChannel = guildChannels.find(c => 
                c && c.type === ChannelType.GuildText && 
                c.name.toLowerCase() === 'completed-transactions'
            );
            
            // Priority 2: Contains completed-transactions
            if (!targetChannel) {
                targetChannel = guildChannels.find(c => 
                    c && c.type === ChannelType.GuildText && 
                    c.name.toLowerCase().includes('completed-transactions')
                );
            }

            // Priority 3: Contains completed/deals/transac, but not current channel, and not a ticket channel
            if (!targetChannel) {
                targetChannel = guildChannels.find(c =>
                    c && c.type === ChannelType.GuildText &&
                    c.id !== channel.id &&
                    !c.name.toLowerCase().includes('ticket') &&
                    !c.name.toLowerCase().startsWith('buy-') &&
                    !c.name.toLowerCase().startsWith('sell-') &&
                    (c.name.toLowerCase().includes('deal') || 
                     c.name.toLowerCase().includes('transac') || 
                     c.name.toLowerCase().includes('completed'))
                );
            }
        }
    }
    if (!targetChannel) {
        targetChannel = channel;
    }

    const botId = channel.client.user.id;
    const buyerId = detected.buyerId;
    const sellerId = detected.sellerId;

    const buyerMember = channel.guild.members.cache.get(buyerId);
    let buyerName = buyerMember?.displayName;
    if (!buyerName) {
        const buyerUser = channel.guild.client.users.cache.get(buyerId);
        buyerName = buyerUser?.displayName || buyerUser?.username || buyerId;
    }

    const sellerMember = channel.guild.members.cache.get(sellerId);
    let sellerName = sellerMember?.displayName;
    if (!sellerName) {
        const sellerUser = channel.guild.client.users.cache.get(sellerId);
        sellerName = sellerUser?.displayName || sellerUser?.username || sellerId;
    }

    const dealRecord = await logDeal(guildId, {
        buyerId,
        sellerId,
        buyerName,
        sellerName,
        usdtAmount: detected.usdtAmount,
        usdAmount: detected.usdAmount,
        txHash: detected.txHash,
        dealInfo: detected.dealInfo,
        paymentMethod: detected.paymentMethod,
        network: detected.network,
        isBuy: !detected.isSell,
        status: 'Completed',
        loggedBy: executorId || (buyerId === botId ? sellerId : buyerId)
    }, botId);

    const dealEmbed = buildDealEmbed(dealRecord, config, null, channel.guild);
    const publicComponents = buildDealComponents(config.vouchChannelId, dealRecord.dealId, channel.guild);

    const sentMsg = await targetChannel.send({
        embeds: [dealEmbed],
        components: [publicComponents]
    });

    dealRecord.messageId = sentMsg.id;
    dealRecord.channelId = targetChannel.id;

    // Mark ticket as completed in database
    if (channel) {
        const ticketData = await getTicketData(guildId, channel.id).catch(() => null);
        if (ticketData) {
            ticketData.dealCompleted = true;
            await saveTicketData(guildId, channel.id, ticketData).catch(() => null);
        }
    }

    // Call helper to send vouch/snap redirect messages and schedule 30-min auto-close
    if (channel && channel.id !== targetChannel.id) {
        await sendVouchMessagesAndScheduleClose(channel, dealRecord).catch(() => null);
    }

    // Post to transaction-details if it exists
    await sendTransactionDetailsLog(channel.guild, dealRecord).catch(() => null);

    // Post to transactions-certificate if it exists
    await sendTransactionCertificate(channel.guild, dealRecord).catch(() => null);

    // Update serverstats counters in real-time
    try {
        const { updateP2PCounters } = await import('./serverstatsService.js');
        await updateP2PCounters(channel.client, channel.guild);
    } catch (err) {
        logger.error('Failed to update P2P counters on deal completion:', err);
    }

    return dealRecord;
}

/**
 * Sends transaction complete feedback/vouch messages and schedules auto-closing of the ticket channel after 30 minutes.
 */
export async function sendVouchMessagesAndScheduleClose(channel, dealRecord) {
    if (!channel || !dealRecord) return;

    // Check if this is actually a ticket channel before sending vouch messages and closing
    const name = channel.name?.toLowerCase() || '';
    const isTicket = name.includes('ticket') || name.startsWith('buy-') || name.startsWith('sell-') || name.startsWith('p2p-');
    if (!isTicket) return;

    // Message 1: Vouch/Feedback request
    const guildChannels = await channel.guild.channels.fetch().catch(() => null) || channel.guild.channels.cache;
    const snapsChannel = guildChannels.find(c => 
        c && c.type === ChannelType.GuildText && 
        (c.name.toLowerCase().includes('snap') || c.name.toLowerCase().includes('screenshot'))
    );

    // Resolve the human user (ticket creator)
    const botId = channel.client.user.id;
    const humanUserId = (dealRecord.buyerId === 'server' || dealRecord.buyerId === botId) ? dealRecord.sellerId : dealRecord.buyerId;

    const successEmbedObj = new EmbedBuilder()
        .setTitle('🎉 Transaction Complete')
        .setDescription(
            `Thank you for trading with **ICN**! 🎉\n\n` +
            `The trade of **${dealRecord.usdtAmount} USDT** has been marked as complete and logged.\n\n` +
            `• **⭐ Submit Vouch:** Please click below to submit feedback about your experience.\n` +
            `• **📸 Share Snaps:** Please click below to upload your payment screenshot/receipt in the ${snapsChannel ? `<#${snapsChannel.id}>` : '#transaction-snaps'} channel.\n\n` +
            `🕒 **Notice:** This ticket will be automatically closed in **30 minutes**. Please copy any details you need.`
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

    if (snapsChannel) {
        ticketComponents.addComponents(
            new ButtonBuilder()
                .setLabel('📸 Go to #transaction-snaps')
                .setStyle(ButtonStyle.Link)
                .setURL(`https://discord.com/channels/${channel.guild.id}/${snapsChannel.id}`)
        );
    } else {
        ticketComponents.addComponents(
            new ButtonBuilder()
                .setCustomId('p2p_snaps_not_found')
                .setLabel('📸 Share Screenshots')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(true)
        );
    }

    await channel.send({
        embeds: [successEmbedObj],
        components: [ticketComponents]
    }).catch(() => null);

    // Ping the user so they are aware the ticket will close in 30 minutes
    await channel.send({
        content: `🔔 <@${humanUserId}>, transaction complete! This ticket will automatically close in **30 minutes**.`
    }).catch(() => null);

    // Schedule auto-close in 30 minutes (1800000 ms)
    setTimeout(async () => {
        try {
            const freshChannel = channel.guild.channels.cache.get(channel.id) || 
                                 await channel.guild.channels.fetch(channel.id).catch(() => null);
            if (!freshChannel) return;

            const { closeTicket } = await import('./ticket.js');
            await closeTicket(freshChannel, channel.client.user, 'Auto-logged P2P Deal complete.');

            const { cleanP2PPortalChannels } = await import('./p2pService.js');
            await cleanP2PPortalChannels(channel.guild).catch(() => null);
        } catch (closeErr) {
            logger.error('Failed to auto-close ticket after 30 minutes:', closeErr);
        }
    }, 30 * 60 * 1000);
}

function resolveHumanTraderId(deal, botId) {
    if (deal.buyerId && deal.buyerId !== 'server' && deal.buyerId !== botId) return deal.buyerId;
    if (deal.sellerId && deal.sellerId !== 'server' && deal.sellerId !== botId) return deal.sellerId;
    return null;
}

/**
 * Builds the Admin (#transaction-details) or Public (#completed-transactions) Deal Embed.
 * Only applies to newly posted transactions going forward.
 */
export function buildDealEmbed(deal, config = DEFAULT_P2P_CONFIG, formattedDate = null, guild = null, revealUsers = false) {
    const numUsdt = parseFloat(deal.usdtAmount) || 0;
    const usdVal = deal.usdAmount ? formatCurrency(deal.usdAmount, '$', 'USD') : formatCurrency(numUsdt, '$', 'USD');
    const usdtVal = `${numUsdt} USDT`;

    const dealInfoText = deal.dealInfo || 'P2P USDT Transfer';
    const statusText = deal.status || 'Completed';
    const networkBadge = deal.network || normalizeDealNetwork(deal.txHash) || null;
    const botId = guild?.client?.user?.id;

    let buyerTag = '';
    let sellerTag = '';
    if (guild) {
        const buyerMember = guild.members.cache.get(deal.buyerId);
        const buyerUser = guild.client?.users?.cache?.get(deal.buyerId);
        const resolvedBuyerName = buyerMember?.displayName || buyerUser?.displayName || buyerUser?.username || deal.buyerName;
        if (resolvedBuyerName) buyerTag = ` (${resolvedBuyerName})`;

        const sellerMember = guild.members.cache.get(deal.sellerId);
        const sellerUser = guild.client?.users?.cache?.get(deal.sellerId);
        const resolvedSellerName = sellerMember?.displayName || sellerUser?.displayName || sellerUser?.username || deal.sellerName;
        if (resolvedSellerName) sellerTag = ` (${resolvedSellerName})`;
    } else {
        if (deal.buyerName) buyerTag = ` (${deal.buyerName})`;
        if (deal.sellerName) sellerTag = ` (${deal.sellerName})`;
    }

    const botLabel = '@USDT MarketPlace';
    const buyerDisplay = (deal.buyerId === 'server' || deal.buyerId === botId)
        ? botLabel
        : (revealUsers ? `<@${deal.buyerId}>${buyerTag}` : `\`${deal.buyerId}\``);
    const sellerDisplay = (deal.sellerId === 'server' || deal.sellerId === botId)
        ? botLabel
        : (revealUsers ? `<@${deal.sellerId}>${sellerTag}` : `\`${deal.sellerId}\``);

    const now = deal.timestamp ? new Date(deal.timestamp) : new Date();
    const timestampText = now.toLocaleString('en-US', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: '2-digit',
        year: '2-digit',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
    });

    if (revealUsers) {
        const methodText = deal.paymentMethod || 'P2P Deal';
        const staffDisplay = deal.loggedBy ? `<@${deal.loggedBy}>` : 'Auto-MM';
        const usdtWithNetwork = networkBadge ? `**${usdtVal}** \`${networkBadge}\`` : `**${usdtVal}**`;
        const footerNetwork = networkBadge ? ` • ${networkBadge} Network` : '';

        return new EmbedBuilder()
            .setAuthor({ name: `ICN ADMIN AUDIT LEDGER • ${deal.dealId || 'SETTLEMENT'}` })
            .setTitle(`Settlement Record • ${dealInfoText}`)
            .setDescription('> *Internal escrow settlement log with full trader & network audit.*')
            .addFields(
                { name: 'Parties', value: `${buyerDisplay} → ${sellerDisplay}`, inline: true },
                { name: 'Amount & Network', value: `≈ ${usdVal} / ${usdtWithNetwork}`, inline: true },
                { name: 'Method & Staff', value: `\`${methodText}\` · ${staffDisplay}`, inline: true }
            )
            .setColor('#F59E0B')
            .setFooter({ text: `ICN Transaction Audit Ledger${footerNetwork} | ${timestampText}` });
    }

    let footerBase = config.footerText || 'ICN Verified Successful Deal';
    footerBase = footerBase.replace(/Vanta/ig, 'ICN');

    return new EmbedBuilder()
        .setAuthor({ name: 'INNER CIRCLE NETWORK • VERIFIED DEAL' })
        .setTitle(`${config.titleText || 'Successful Transaction'} • ${dealInfoText}`)
        .setDescription('> *Protected inside private ICN escrow ticket — verified and settled safely.*')
        .addFields(
            { name: 'Trader ID', value: `${buyerDisplay} and ${sellerDisplay}`, inline: true },
            { name: 'Settled Volume', value: `≈ ${usdVal} / **${usdtVal}**`, inline: true },
            { name: 'Deal & Status', value: `${dealInfoText}\nStatus: \`${statusText}\``, inline: true }
        )
        .setColor('#10B981')
        .setFooter({ text: `${footerBase} | ${timestampText}` });
}

/**
 * Interactive button row for public #completed-transactions embeds.
 */
export function buildDealComponents(vouchChannelId, dealId, guild = null) {
    const row = new ActionRowBuilder();

    if (dealId) {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`p2p_deal_verify:${dealId}`)
                .setLabel('Verify Deal Proof')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji('🛡️')
        );
    }

    let targetVouchId = vouchChannelId;
    if (!targetVouchId && guild?.channels?.cache) {
        const ch = guild.channels.cache.find(c =>
            c && c.isTextBased() && (
                c.name.toLowerCase().includes('feedback-comment') ||
                c.name.toLowerCase().includes('gws-vouches') ||
                c.name.toLowerCase().includes('vouch')
            )
        );
        if (ch) targetVouchId = ch.id;
    }

    if (guild?.id && targetVouchId) {
        row.addComponents(
            new ButtonBuilder()
                .setLabel('Check Vouches')
                .setStyle(ButtonStyle.Link)
                .setURL(`https://discord.com/channels/${guild.id}/${targetVouchId}`)
                .setEmoji('📌')
        );
    } else {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`p2p_goto_vouch:${targetVouchId || 'default'}`)
                .setLabel('Check Vouches')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji('📌')
        );
    }

    return row;
}

/**
 * Interactive button row for admin-only #transaction-details embeds.
 */
export function buildTransactionDetailsComponents(deal, botId = null) {
    const row = new ActionRowBuilder();
    if (deal?.dealId) {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`p2p_deal_audit:${deal.dealId}`)
                .setLabel('Full Audit & Tx Info')
                .setStyle(ButtonStyle.Primary)
                .setEmoji('🔍')
        );
    }

    const traderId = deal ? resolveHumanTraderId(deal, botId) : null;
    if (traderId) {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId(`p2p_deal_copy_id:${traderId}`)
                .setLabel('Copy Trader ID')
                .setStyle(ButtonStyle.Secondary)
                .setEmoji('📋')
        );
    }

    return row;
}

/**
 * Helper to dynamically resolve P2P Buy and Sell channel IDs from a guild.
 */
export function resolveP2PChannels(guild) {
    if (!guild || !guild.channels) return { buyChannelId: null, sellChannelId: null };
    const channels = guild.channels.cache;
    const buyChannel = channels.find(c => c && c.isTextBased() && (
        c.name.includes('looking-to-buy') || c.name.includes('buy-usdt') || c.name === 'buy'
    ));
    const sellChannel = channels.find(c => c && c.isTextBased() && (
        c.name.includes('looking-to-sell') || c.name.includes('sell-usdt') || c.name === 'sell'
    ));
    return {
        buyChannelId: buyChannel ? buyChannel.id : null,
        sellChannelId: sellChannel ? sellChannel.id : null
    };
}

/**
 * Builds the Ultra-Professional USDT Market Price Update Embed matching reference design.
 */
export function buildPriceUpdateEmbed(priceData, guildName = 'ICN Network') {
    const symbol = priceData.symbol || '₹';
    const buyNum = parseFloat(priceData.buyPrice) || 0;
    const sellNum = parseFloat(priceData.sellPrice) || 0;

    const formattedBuy = `${symbol} ${buyNum.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}`;
    const formattedSell = `${symbol} ${sellNum.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}`;

    const description = [
        `**${guildName}** has updated the real-time P2P exchange rates.`,
        `Select an option below to be redirected to the secure portal channels where you can request a Buy or Sell ticket.`
    ].join('\n');

    const embed = new EmbedBuilder()
        .setTitle('📈 USDT Market Price Update')
        .setDescription(description)
        .setColor('#FFC107')
        .addFields(
            { name: '🟢 Buy Price', value: `\`\`\`\n${formattedBuy}\n\`\`\``, inline: true },
            { name: '🔴 Sell Price', value: `\`\`\`\n${formattedSell}\n\`\`\``, inline: true }
        );

    const now = new Date();
    const timestampStr = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    embed.setFooter({ text: `${guildName} - Market Sync • Today at ${timestampStr}` });

    return embed;
}

/**
 * Builds the action row buttons for price updates, dynamically setting direct channel link redirect buttons.
 */
export function buildPriceComponents(vouchChannelId, guildId = null, buyChannelId = null, sellChannelId = null) {
    const row = new ActionRowBuilder();

    if (guildId && buyChannelId) {
        row.addComponents(
            new ButtonBuilder()
                .setLabel('🟢 Buy USDT')
                .setStyle(ButtonStyle.Link)
                .setURL(`https://discord.com/channels/${guildId}/${buyChannelId}`)
        );
    } else {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId('p2p_price_buy')
                .setLabel('🟢 Buy USDT')
                .setStyle(ButtonStyle.Success)
        );
    }

    if (guildId && sellChannelId) {
        row.addComponents(
            new ButtonBuilder()
                .setLabel('🔴 Sell USDT')
                .setStyle(ButtonStyle.Link)
                .setURL(`https://discord.com/channels/${guildId}/${sellChannelId}`)
        );
    } else {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId('p2p_price_sell')
                .setLabel('🔴 Sell USDT')
                .setStyle(ButtonStyle.Danger)
        );
    }

    return row;
}

export async function logDeal(guildId, dealData, botId = null) {
    const dealsKey = getP2PDealsKey(guildId);
    const rawDeals = await getFromDb(dealsKey, []);
    const deals = Array.isArray(rawDeals) ? rawDeals : [];

    const dealId = dealData.dealId || `ICN-TX-${Date.now().toString(36).toUpperCase()}`;
    const timestamp = new Date().toISOString();

    const record = {
        dealId,
        guildId,
        buyerId: dealData.buyerId,
        sellerId: dealData.sellerId,
        buyerName: dealData.buyerName || null,
        sellerName: dealData.sellerName || null,
        usdtAmount: dealData.usdtAmount,
        usdAmount: dealData.usdAmount || dealData.usdtAmount,
        txHash: dealData.txHash || null,
        dealInfo: dealData.dealInfo || 'P2P Deal',
        paymentMethod: dealData.paymentMethod || null,
        network: normalizeDealNetwork(dealData.network || dealData.txHash || dealData.dealInfo),
        status: dealData.status || 'Completed',
        loggedBy: dealData.loggedBy,
        timestamp,
        messageId: null,
        channelId: null
    };

    deals.push(record);
    await setInDb(dealsKey, deals);

    const singleDealKey = getP2PDealKey(guildId, dealId);
    await setInDb(singleDealKey, record);

    await updateUserStats(guildId, dealData.buyerId, record, botId);
    await updateUserStats(guildId, dealData.sellerId, record, botId);

    // Track daily online spent (UPI/IMPS limit: 260 USDT) only for completed Buy deals paid via UPI or IMPS
    const paymentMethodUpper = (dealData.paymentMethod || '').trim().toUpperCase();
    const isUpiOrImps = paymentMethodUpper === 'UPI' || paymentMethodUpper === 'IMPS';
    const isBuyDeal = dealData.isBuy === true ||
        (dealData.dealInfo && dealData.dealInfo.toLowerCase().includes('buy')) ||
        (dealData.buyerId && dealData.buyerId !== 'server' && dealData.buyerId !== botId && (dealData.sellerId === botId || dealData.sellerId === 'server'));

    if (record.status === 'Completed' && isBuyDeal && isUpiOrImps) {
        const buyerId = dealData.buyerId;
        if (buyerId && buyerId !== 'server' && buyerId !== botId) {
            try {
                await addDailyOnlineSpent(guildId, buyerId, dealData.usdtAmount);
                logger.info(`[Daily UPI Quota] Added ${dealData.usdtAmount} USDT to daily UPI/IMPS spent for buyer ${buyerId}.`);
            } catch (err) {
                logger.error('[Daily UPI Quota] Failed to update daily UPI/IMPS spent in logDeal:', err);
            }
        }
    }

    return record;
}

/**
 * Updates P2P deal stats for a user.
 */
async function updateUserStats(guildId, userId, dealRecord, botId = null) {
    if (!userId || userId === 'server' || userId === botId) return;
    const userStatsKey = getP2PUserStatsKey(guildId, userId);
    const current = await getFromDb(userStatsKey, {
        totalDeals: 0,
        completedDeals: 0,
        totalUsdtVolume: 0,
        lastDealTimestamp: null
    });

    const isCompleted = dealRecord.status === 'Completed';
    const amountNum = parseFloat(dealRecord.usdtAmount) || 0;

    const updated = {
        totalDeals: (current.totalDeals || 0) + 1,
        completedDeals: isCompleted ? (current.completedDeals || 0) + 1 : (current.completedDeals || 0),
        totalUsdtVolume: (current.totalUsdtVolume || 0) + (isCompleted ? amountNum : 0),
        lastDealTimestamp: dealRecord.timestamp
    };

    await setInDb(userStatsKey, updated);
    return updated;
}

/**
 * Gets P2P stats for a user in a guild.
 */
export async function getUserP2PStats(guildId, userId) {
    const userStatsKey = getP2PUserStatsKey(guildId, userId);
    return await getFromDb(userStatsKey, {
        totalDeals: 0,
        completedDeals: 0,
        totalUsdtVolume: 0,
        lastDealTimestamp: null
    });
}

/**
 * Gets global guild P2P stats.
 */
export async function getGuildP2PStats(guildId) {
    const dealsKey = getP2PDealsKey(guildId);
    const rawDeals = await getFromDb(dealsKey, []);
    const deals = Array.isArray(rawDeals) ? rawDeals : [];
    
    const completed = deals.filter(d => d.status === 'Completed');
    const totalVolume = completed.reduce((acc, d) => acc + (parseFloat(d.usdtAmount) || 0), 0);

    return {
        totalDeals: deals.length,
        completedDeals: completed.length,
        totalUsdtVolume: totalVolume
    };
}

/**
 * Automatically cleans P2P portal/price channels by removing non-panel clutter messages.
 */
export async function cleanP2PPortalChannels(guild) {
    if (!guild || !guild.channels) return;
    try {
        const channels = await guild.channels.fetch().catch(() => null);
        if (!channels) return;

        const targetChannels = channels.filter(c => c && c.isTextBased() && (
            c.name.includes('looking-to-buy') || c.name.includes('buy-usdt') || c.name === 'buy' ||
            c.name.includes('looking-to-sell') || c.name.includes('sell-usdt') || c.name === 'sell' ||
            c.name.includes('usdt-price') || c.name === 'price'
        ));

        for (const channel of targetChannels.values()) {
            const msgs = await channel.messages.fetch({ limit: 100 }).catch(() => null);
            if (!msgs || msgs.size === 0) continue;
            const toDelete = [];
            for (const msg of msgs.values()) {
                // Skip if sender is an admin or has manage permissions
                const isAdmin = msg.member?.permissions.has(PermissionFlagsBits.ManageMessages) || 
                                msg.member?.permissions.has(PermissionFlagsBits.ManageGuild) ||
                                (msg.author && msg.author.id === guild.ownerId);
                if (isAdmin) continue;

                // Skip if it's the bot's own P2P portal or price update panel
                const isMainPanel = msg.author.id === guild.client.user.id && 
                                    msg.embeds.some(e => e.title && (
                                        e.title.includes('P2P Portal') || 
                                        e.title.includes('Market Price Update')
                                    ));

                if (!isMainPanel) {
                    toDelete.push(msg);
                }
            }

            if (toDelete.length > 0) {
                try {
                    await channel.bulkDelete(toDelete).catch(async () => {
                        for (const m of toDelete) {
                            await m.delete().catch(() => null);
                        }
                    });
                } catch (_) {
                    for (const m of toDelete) {
                        await m.delete().catch(() => null);
                    }
                }
            }
        }
    } catch (err) {
        logger.error('Error cleaning P2P portal channels:', err.message);
    }
}

/**
 * Resolves the latest buy and sell prices from configuration database or channel fallback.
 */
export async function resolveLatestPrices(guild) {
    const config = await getP2PConfig(guild.id).catch(() => null) || DEFAULT_P2P_CONFIG;
    
    let buyPrice = parseFloat(config.lastBuyPrice);
    let sellPrice = parseFloat(config.lastSellPrice);
    
    if (!isNaN(buyPrice) && !isNaN(sellPrice) && buyPrice > 0 && sellPrice > 0) {
        return { buyPrice, sellPrice };
    }
    
    try {
        const guildChannels = await guild.channels.fetch().catch(() => null) || guild.channels.cache;
        const priceChannel = guildChannels.find(c =>
            c && c.isTextBased() &&
            (c.id === config.priceChannelId || c.name.toLowerCase().includes('usdt-price') || c.name.toLowerCase() === 'price')
        );
        
        if (priceChannel) {
            const messages = await priceChannel.messages.fetch({ limit: 20 }).catch(() => null);
            if (messages) {
                const priceMsg = messages.find(m => 
                    m.author.id === guild.client.user.id && 
                    m.embeds.some(e => e.title && e.title.includes('Market Price Update'))
                );
                
                if (priceMsg && priceMsg.embeds[0]) {
                    const fields = priceMsg.embeds[0].fields || [];
                    
                    let buyVal = null;
                    let sellVal = null;
                    
                    for (const field of fields) {
                        const name = field.name.toLowerCase();
                        if (name.includes('buy')) {
                            const match = field.value.replace(/```/g, '').match(/(\d+(\.\d+)?)/);
                            if (match) buyVal = parseFloat(match[1]);
                        } else if (name.includes('sell')) {
                            const match = field.value.replace(/```/g, '').match(/(\d+(\.\d+)?)/);
                            if (match) sellVal = parseFloat(match[1]);
                        }
                    }
                    
                    if (buyVal && sellVal) {
                        config.lastBuyPrice = buyVal;
                        config.lastSellPrice = sellVal;
                        await saveP2PConfig(guild.id, config).catch(() => null);
                        return { buyPrice: buyVal, sellPrice: sellVal };
                    }
                }
            }
        }
    } catch (err) {
        logger.error('Failed to resolve price from channel fallback:', err);
    }
    
    return { buyPrice: 105, sellPrice: 98 };
}

/**
 * Sends transaction complete detailed log messages with unmasked user mentions to the #transaction-details channel.
 */
export async function getP2PDealById(guildId, dealId) {
    if (!guildId || !dealId) return null;
    const single = await getFromDb(getP2PDealKey(guildId, dealId), null);
    if (single) return single;

    const deals = await getFromDb(getP2PDealsKey(guildId), []);
    if (Array.isArray(deals)) {
        return deals.find(d => d && d.dealId === dealId) || null;
    }
    return null;
}

export async function sendTransactionDetailsLog(guild, deal) {
    if (!guild || !deal) return;
    try {
        const guildChannels = await guild.channels.fetch().catch(() => null) || guild.channels.cache;
        if (!guildChannels) return;

        const targetChannel = guildChannels.find(c => 
            c && c.type === ChannelType.GuildText && 
            (c.name.toLowerCase() === 'transaction-details' || 
             c.name.toLowerCase().includes('transaction-details'))
        );

        if (!targetChannel) {
            logger.warn(`[P2P] 'transaction-details' channel not found in guild ${guild.id}`);
            return;
        }

        const config = await getP2PConfig(guild.id).catch(() => null);

        // Fetch buyer and seller to populate cache so usernames resolve correctly
        const botId = guild.client?.user?.id;
        if (deal.buyerId && deal.buyerId !== 'server' && deal.buyerId !== botId) {
            await guild.members.fetch(deal.buyerId).catch(() => null);
            await guild.client.users.fetch(deal.buyerId).catch(() => null);
        }
        if (deal.sellerId && deal.sellerId !== 'server' && deal.sellerId !== botId) {
            await guild.members.fetch(deal.sellerId).catch(() => null);
            await guild.client.users.fetch(deal.sellerId).catch(() => null);
        }

        const embed = buildDealEmbed(deal, config || DEFAULT_P2P_CONFIG, null, guild, true);
        const componentsRow = buildTransactionDetailsComponents(deal, botId);

        await targetChannel.send({
            embeds: [embed],
            components: componentsRow.components.length > 0 ? [componentsRow] : []
        });
    } catch (err) {
        logger.error('[P2P] Failed to send transaction details log:', err);
    }
}

/**
 * Sends a prestigious ICN Transaction Achievement Award Certificate image into the #transactions-certificate channel.
 */
export async function sendTransactionCertificate(guild, deal) {
    if (!guild || !deal) return;
    try {
        const config = await getP2PConfig(guild.id).catch(() => null) || DEFAULT_P2P_CONFIG;
        const guildChannels = await guild.channels.fetch().catch(() => null) || guild.channels.cache;
        if (!guildChannels) return;

        let targetChannel = null;
        if (config.certificateChannelId) {
            targetChannel = guildChannels.get(config.certificateChannelId);
        }

        if (!targetChannel) {
            // 1. Direct name matches (with or without 's')
            targetChannel = guildChannels.find(c =>
                c && c.type === ChannelType.GuildText && (
                    c.name.toLowerCase() === 'transaction-certificate' ||
                    c.name.toLowerCase() === 'transactions-certificate' ||
                    c.name.toLowerCase() === 'transaction-certificates' ||
                    c.name.toLowerCase() === 'transaction-cert' ||
                    c.name.toLowerCase() === 'transactions-cert' ||
                    c.name.toLowerCase().includes('transaction-certificate') ||
                    c.name.toLowerCase().includes('transactions-certificate') ||
                    c.name.toLowerCase().includes('transaction-cert')
                )
            );

            // 2. Emoji-tolerant normalized check (e.g. 📜・transaction-certificate)
            if (!targetChannel) {
                targetChannel = guildChannels.find(c => {
                    if (!c || c.type !== ChannelType.GuildText) return false;
                    const normalized = c.name.toLowerCase().replace(/[^a-z0-9-]/g, '');
                    return normalized === 'transaction-certificate' ||
                           normalized === 'transactions-certificate' ||
                           normalized.includes('transaction-certificate') ||
                           normalized.includes('transactions-certificate') ||
                           normalized.includes('transactioncert');
                });
            }
        }

        if (!targetChannel) {
            logger.warn(`[P2P] 'transactions-certificate' channel not found in guild ${guild.id}`);
            return;
        }

        // Determine human recipient trader
        const botId = guild.client?.user?.id;
        const humanUserId = (deal.buyerId === 'server' || deal.buyerId === botId) 
            ? deal.sellerId 
            : deal.buyerId;

        let traderDisplayName = deal.buyerName || deal.sellerName || 'Valued Trader';

        if (humanUserId && humanUserId !== 'server' && humanUserId !== botId) {
            try {
                const member = await guild.members.fetch(humanUserId).catch(() => null);
                if (member) {
                    traderDisplayName = member.displayName || member.user?.globalName || member.user?.username || traderDisplayName;
                } else {
                    const user = await guild.client.users.fetch(humanUserId).catch(() => null);
                    if (user) {
                        traderDisplayName = user.globalName || user.username || traderDisplayName;
                    }
                }
            } catch (fetchErr) {
                logger.debug('Could not fetch member for certificate name:', fetchErr.message);
            }
        }

        const { generateTransactionCertificate } = await import('../utils/transactionCertificateCard.js');
        const attachment = await generateTransactionCertificate({
            traderName: traderDisplayName,
            amount: deal.usdtAmount || 500,
            date: deal.timestamp ? new Date(deal.timestamp) : new Date(),
            dealId: deal.dealId || `ICN-TX-${Date.now().toString(36).toUpperCase()}`,
            guildName: guild.name || 'ICN Network'
        });

        if (!attachment) {
            logger.error('[P2P] Failed to generate transaction certificate attachment.');
            return;
        }

        // Collect human users involved in the deal to tag them
        const userTags = [];
        if (humanUserId && humanUserId !== 'server' && humanUserId !== botId && /^\d{17,20}$/.test(String(humanUserId))) {
            userTags.push(`<@${humanUserId}>`);
        }
        if (deal.sellerId && deal.sellerId !== 'server' && deal.sellerId !== botId && /^\d{17,20}$/.test(String(deal.sellerId)) && !userTags.includes(`<@${deal.sellerId}>`)) {
            userTags.push(`<@${deal.sellerId}>`);
        }
        if (deal.buyerId && deal.buyerId !== 'server' && deal.buyerId !== botId && /^\d{17,20}$/.test(String(deal.buyerId)) && !userTags.includes(`<@${deal.buyerId}>`)) {
            userTags.push(`<@${deal.buyerId}>`);
        }

        const messagePayload = {
            files: [attachment]
        };

        if (userTags.length > 0) {
            messagePayload.content = userTags.join(' ');
        }

        await targetChannel.send(messagePayload);

        logger.info(`[P2P] Successfully posted transaction certificate image to #${targetChannel.name} for ${traderDisplayName} (${deal.usdtAmount} USDT)`);
    } catch (err) {
        logger.error('[P2P] Failed to send transaction certificate:', err);
    }
}


