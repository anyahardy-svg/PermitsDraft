/**
 * Inline contractor-data split modules into index.ts (Dashboard single-file deploy).
 */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'supabase', 'functions', 'contractor-data');
const modDir = path.join(dir, 'source-modules');
let index = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8');

// Remove previous inline block if re-running.
index = index.replace(
  /\n\/\/ --- inlined induction admin[\s\S]*?\/\/ --- end inlined induction admin ---\n/,
  '\n',
);
index = index.replace(
  /import \{\s*getCompletedInductionsByContractorAdmin,\s*setContractorCompletedInductionsAdmin,\s*\} from "\.\/contractorCompletedInductionsAdmin\.ts";\n\n/,
  '',
);

function stripModule(src) {
  return src
    .split('\n')
    .filter((line) => !line.startsWith('import '))
    .join('\n')
    .replace(/^export function /gm, 'function ')
    .replace(/^export async function /gm, 'async function ');
}

let nzDates = stripModule(fs.readFileSync(path.join(modDir, 'nzDates.ts'), 'utf8'));
nzDates = nzDates.replace(/function getNzYmd\([\s\S]*?^}\n/m, '');

const schedule = stripModule(fs.readFileSync(path.join(modDir, 'inductionReminderSchedule.ts'), 'utf8'));
const admin = stripModule(fs.readFileSync(path.join(modDir, 'contractorCompletedInductionsAdmin.ts'), 'utf8'));

const bundle = `\n// --- inlined induction admin (Dashboard single-file deploy) ---\n${nzDates}\n${schedule}\n${admin}\n// --- end inlined induction admin ---\n`;

const marker = 'import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";\n';
if (!index.includes(marker)) {
  throw new Error('Expected supabase import marker in contractor-data/index.ts');
}

index = index.replace(
  /\/\*\* Inlined for Supabase Dashboard[^*]*\*\/\n/,
  '/** Inlined for Supabase Dashboard deploy (single index.ts — no sibling imports). */\n',
);
if (!index.includes('Inlined for Supabase Dashboard')) {
  index = index.replace(marker, marker + '/** Inlined for Supabase Dashboard deploy (single index.ts). */\n');
} else {
  index = index.replace(marker, marker + bundle);
}

if (!index.includes('// --- inlined induction admin')) {
  index = index.replace(marker, marker + bundle);
}

fs.writeFileSync(path.join(dir, 'index.ts'), index);
console.log('bundled contractor-data/index.ts');