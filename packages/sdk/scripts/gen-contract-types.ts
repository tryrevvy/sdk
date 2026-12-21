import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateContractTypes } from './contract-types.js';

const target = fileURLToPath(new URL('../src/generated/contract.ts', import.meta.url));
writeFileSync(target, await generateContractTypes());
process.stdout.write(`wrote ${target}\n`);
