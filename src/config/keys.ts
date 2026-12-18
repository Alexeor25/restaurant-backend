
import fs from 'fs';
import path from 'path';

const keysDir = path.resolve(__dirname, '../keys');

export const keys = {
  privateKey: fs.readFileSync(path.join(keysDir, 'private_key.pem'), 'utf8'),
  publicKey: fs.readFileSync(path.join(keysDir, 'public_key.pem'), 'utf8'),
};