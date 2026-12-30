/** 사용법: node tools/pr-checks/cli.mjs [이전 커밋=origin/main] [계약 파일] */
import { appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runChecks } from './checks.mjs';
import { toAnnotations, toMarkdown } from './report.mjs';
import { git } from './sandbox.mjs';

const [target = 'origin/main', contractsFile = join(import.meta.dirname, 'contracts.mjs')] = process.argv.slice(2);
const root = git(process.cwd(), 'rev-parse', '--show-toplevel').trim();
const base = git(root, 'merge-base', target, 'HEAD').trim();
const { default: contracts } = await import(pathToFileURL(resolve(contractsFile)));

const started = performance.now();
const result = await runChecks({ root, base, contracts });
const report = `${toMarkdown(result)}\n이전 커밋 \`${base.slice(0, 7)}\` · 걸린 시간 ${((performance.now() - started) / 1000).toFixed(1)}초\n`;

console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
if (process.env.GITHUB_ACTIONS) console.log(toAnnotations(result).join('\n'));
process.exitCode = result.blocked ? 1 : 0;
