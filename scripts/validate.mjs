#!/usr/bin/env node
import { report, validateContent } from './lib/validate-content.mjs';

const result = await validateContent();
report(result);
process.exit(result.errors.length ? 1 : 0);
