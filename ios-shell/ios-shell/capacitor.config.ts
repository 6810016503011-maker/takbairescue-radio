
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'th.takbairescue.radio',
  appName: 'TAKBAIRESCUE',
  webDir: 'www',
  server: {
    url: 'https://takbairescue-radio.takbairescue.workers.dev',
    cleartext: false
  }
};

export default config;
