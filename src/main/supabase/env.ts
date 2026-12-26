import fs from 'fs';
import path from 'path';
import { isPreview } from '../preview';


let loaded = false;

export function loadEnv(): void {
  if (loaded) return;
  loaded = true;
  if (isPreview()) return; // no keys of any kind

  const candidates = [
    path.resolve(process.cwd(), '.env'),
    
    path.resolve(__dirname, '../../../.env'),
  ];

  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq === -1) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        if (key && process.env[key] === undefined) process.env[key] = val;
      }
    } catch {
      
    }
  }
}
