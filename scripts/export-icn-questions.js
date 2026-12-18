import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import { REST } from '@discordjs/rest';
import { Routes } from 'discord.js';
import { resolvePostgresPoolConfig } from '../src/config/database/postgres.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const QUESTION_PATTERN = /\?|^(how|what|why|when|where|can|could|is|are|do|does|will|should|which|kya|kaise|kitna|kitne|kab|kahan|kyu|kyun|kaun|batao|btao)\b|\b(fee|fees|charges|rate|rates|price|buy|sell|cdm|upi|imps|online|kyc|trc20|bep20|erc20|network|limit|minimum|min|time|timing|timings|delay|late|ban|timeout|scam|dm|verify|verified|ticket|support|payout|bank|freeze)\b/i;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const [rawKey, inlineVal] = token.slice(2).split('=');
    if (inlineVal !== undefined) {
      args[rawKey] = inlineVal;
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      args[rawKey] = argv[i + 1];
      i += 1;
    } else {
      args[rawKey] = true;
    }
  }
  return args;
}

function sanitizeText(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/<@!?\d+>/g, '@user')
    .replace(/<@&\d+>/g, '@role')
    .replace(/<#\d+>/g, '#channel')
    .replace(/\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g, '[TRC20_ADDRESS]')
    .replace(/\b0x[a-fA-F0-9]{40}\b/g, '[EVM_ADDRESS]')
    .replace(/\b[a-zA-Z0-9._-]+@[a-zA-Z]{2,}\b/g, '[UPI_OR_EMAIL]')
    .replace(/\b\d{10,18}\b/g, '[NUMBER]')
    .replace(/\s+/g, ' ')
    .trim();
}

function isMeaningfulQuestion(text) {
  if (!text || text.length < 8 || text.length > 350) return false;
  if (/^(hi|hii+|hey|hello|bro|bhai|ok|okay|thanks|thank you|hmm+|lol|haha+|gm|gn)$/i.test(text)) {
    return false;
  }
  return QUESTION_PATTERN.test(text);
}

function deduplicateQuestions(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const norm = item.question.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(item);
  }
  return result;
}

async function extractFromBackup(backupPath) {
  const raw = await readFile(path.resolve(backupPath), 'utf8');
  const parsed = JSON.parse(raw);
  const rows = Array.isArray(parsed.ticket_data) ? parsed.ticket_data : [];
  return extractTicketQuestions(rows);
}

async function extractFromDatabase(guildFilter = null) {
  if (!process.env.DATABASE_URL) {
    return { supportQueries: [], stats: { totalTickets: 0, p2pTickets: 0, kycTickets: 0, reportTickets: 0, supportTickets: 0 }, skippedDb: true };
  }

  const poolConfig = resolvePostgresPoolConfig();
  const pool = new pg.Pool(poolConfig);

  try {
    const query = guildFilter
      ? 'SELECT guild_id, channel_id, data, created_at FROM ticket_data WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 2000'
      : 'SELECT guild_id, channel_id, data, created_at FROM ticket_data ORDER BY created_at DESC LIMIT 2000';
    const params = guildFilter ? [guildFilter] : [];
    const { rows } = await pool.query(query, params);
    return extractTicketQuestions(rows);
  } finally {
    await pool.end().catch(() => null);
  }
}

function extractTicketQuestions(rows) {
  const supportQueries = [];
  const stats = {
    totalTickets: rows.length,
    p2pTickets: 0,
    kycTickets: 0,
    reportTickets: 0,
    supportTickets: 0,
  };

  for (const row of rows) {
    const payload = typeof row.data === 'string' ? JSON.parse(row.data) : (row.data || row.value || {});
    const reason = String(payload.reason || '').trim();
    if (!reason) continue;

    if (/^(Buy|Sell)\s+/i.test(reason)) {
      stats.p2pTickets += 1;
      continue;
    }
    if (/^KYC Verification/i.test(reason)) {
      stats.kycTickets += 1;
      continue;
    }
    if (/^User Report:/i.test(reason)) {
      stats.reportTickets += 1;
      continue;
    }

    if (/^Support Query:/i.test(reason)) {
      stats.supportTickets += 1;
      const queryText = sanitizeText(reason.replace(/^Support Query:\s*/i, ''));
      if (queryText.length >= 6 && !/^(hi+|hey|hello|bro|hiii+|hahah+.*)$/i.test(queryText)) {
        supportQueries.push({
          source: 'Support Ticket',
          question: queryText,
          createdAt: row.created_at || payload.createdAt || null,
        });
      }
    }
  }

  return {
    supportQueries: deduplicateQuestions(supportQueries),
    stats,
    skippedDb: false,
  };
}

function isTargetChatChannel(channel) {
  if (!channel || (channel.type !== 0 && channel.type !== 5)) return false;
  const name = (channel.name || '').toLowerCase();
  return (
    name.includes('chat') ||
    name.includes('general') ||
    name.includes('p2p') ||
    name.includes('help') ||
    name.includes('ask') ||
    name.includes('support') ||
    name.includes('query') ||
    name.includes('queries')
  );
}

async function fetchChannelMessages(rest, channelId, maxMessages = 500) {
  const collected = [];
  let before = null;

  while (collected.length < maxMessages) {
    const batchLimit = Math.min(100, maxMessages - collected.length);
    const query = new URLSearchParams({ limit: String(batchLimit) });
    if (before) query.set('before', before);

    const batch = await rest.get(Routes.channelMessages(channelId), { query }).catch(() => null);
    if (!Array.isArray(batch) || batch.length === 0) break;

    collected.push(...batch);
    before = batch[batch.length - 1].id;
    if (batch.length < batchLimit) break;
  }

  return collected;
}

async function extractFromDiscord({ guildId, channelIds, limitPerChannel }) {
  const rawToken = process.env.DISCORD_TOKEN || process.env.TOKEN || '';
  const token = rawToken.trim().replace(/^["']|["']$/g, '');
  if (!token) {
    return { chatQuestions: [], scannedChannels: [], skippedDiscord: true };
  }

  const rest = new REST({ version: '10' }).setToken(token);
  const targetGuildIds = guildId
    ? [guildId]
    : (await rest.get(Routes.userGuilds()).catch(() => [])).map((g) => g.id);

  const chatQuestions = [];
  const scannedChannels = [];

  for (const gId of targetGuildIds) {
    const channels = await rest.get(Routes.guildChannels(gId)).catch(() => []);
    if (!Array.isArray(channels)) continue;

    const selected = channelIds.length > 0
      ? channels.filter((c) => channelIds.includes(c.id))
      : channels.filter(isTargetChatChannel);

    for (const ch of selected) {
      const msgs = await fetchChannelMessages(rest, ch.id, limitPerChannel);
      scannedChannels.push({ id: ch.id, name: ch.name, fetched: msgs.length });

      for (const msg of msgs) {
        if (msg.author?.bot || msg.type !== 0) continue;
        const clean = sanitizeText(msg.content);
        if (isMeaningfulQuestion(clean)) {
          chatQuestions.push({
            source: `#${ch.name}`,
            question: clean,
            createdAt: msg.timestamp || null,
          });
        }
      }
    }
  }

  return {
    chatQuestions: deduplicateQuestions(chatQuestions),
    scannedChannels,
    skippedDiscord: false,
  };
}

function formatMarkdownReport({ dbResult, discordResult }) {
  const lines = [
    '# ICN Extracted User Questions (Support Tickets & Chat Channels)',
    '',
    `Generated: \`${new Date().toISOString()}\``,
    '',
    '## Summary',
    `- **Tickets Scanned (DB):** ${dbResult.stats.totalTickets} (P2P: ${dbResult.stats.p2pTickets}, KYC: ${dbResult.stats.kycTickets}, Support: ${dbResult.stats.supportTickets}, Reports: ${dbResult.stats.reportTickets})`,
    `- **Unique Support Queries Extracted:** ${dbResult.supportQueries.length}${dbResult.skippedDb ? ' *(Skipped: DATABASE_URL not set)*' : ''}`,
    `- **Discord Channels Scanned:** ${discordResult.scannedChannels.length}${discordResult.skippedDiscord ? ' *(Skipped: DISCORD_TOKEN not set)*' : ''}`,
    `- **Unique Chat Questions Extracted:** ${discordResult.chatQuestions.length}`,
    '',
  ];

  if (discordResult.scannedChannels.length > 0) {
    lines.push('### Scanned Channels');
    for (const ch of discordResult.scannedChannels) {
      lines.push(`- \`#${ch.name}\` (\`${ch.id}\`): ${ch.fetched} messages scanned`);
    }
    lines.push('');
  }

  lines.push('## 1. Support Ticket Questions');
  if (dbResult.supportQueries.length === 0) {
    lines.push('_No support ticket questions extracted._');
  } else {
    dbResult.supportQueries.forEach((item, idx) => {
      lines.push(`${idx + 1}. **Q:** ${item.question}`);
      lines.push(`   - **Your Answer:** `);
    });
  }
  lines.push('');

  lines.push('## 2. Chat Box / P2P Chat Questions');
  if (discordResult.chatQuestions.length === 0) {
    lines.push('_No chat channel questions extracted._');
  } else {
    discordResult.chatQuestions.forEach((item, idx) => {
      lines.push(`${idx + 1}. **[${item.source}] Q:** ${item.question}`);
      lines.push(`   - **Your Answer:** `);
    });
  }

  return `${lines.join('\n')}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const guildId = typeof args.guild === 'string' ? args.guild.trim() : null;
  const channelIds = typeof args.channels === 'string'
    ? args.channels.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const limitPerChannel = Number(args.limit) > 0 ? Number(args.limit) : 500;
  const backupPath = typeof args.backup === 'string' ? args.backup.trim() : null;
  const outPath = typeof args.out === 'string'
    ? path.resolve(args.out)
    : path.join(__dirname, '..', 'exports', `icn-questions-${new Date().toISOString().slice(0, 10)}.md`);

  const dbResult = backupPath
    ? await extractFromBackup(backupPath)
    : await extractFromDatabase(guildId);

  const discordResult = backupPath
    ? { chatQuestions: [], scannedChannels: [], skippedDiscord: true }
    : await extractFromDiscord({ guildId, channelIds, limitPerChannel });

  const report = formatMarkdownReport({ dbResult, discordResult });

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, report, 'utf8');

  console.log(`Exported ICN questions report to: ${outPath}`);
  console.log(`Support ticket questions: ${dbResult.supportQueries.length} | Chat questions: ${discordResult.chatQuestions.length}`);
}

main().catch((err) => {
  console.error('Failed to export ICN questions:', err.message);
  process.exit(1);
});
