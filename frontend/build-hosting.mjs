import { fileURLToPath } from 'node:url';
import { build } from 'vite';

await build({
  root: fileURLToPath(new URL('.', import.meta.url)),
  mode: 'production',
  plugins: [{
    name: 'require-hosting-cloud-config',
    configResolved({ env }) {
      const required = ['VITE_DYH_API_BASE', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'];
      const missing = required.filter((key) => !env[key]?.trim());
      if (missing.length) {
        throw new Error('Missing Firebase Hosting configuration: ' + missing.join(', '));
      }
    },
  }],
});
