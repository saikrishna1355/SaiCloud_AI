import 'dotenv/config';
import { encrypt } from '../lib/security/crypto';
let input = '';
for await (const chunk of process.stdin) input += chunk;
console.log(encrypt(input.trim()));
