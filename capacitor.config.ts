interface CapacitorConfig {
  appId: string;
  appName: string;
  webDir: string;
  server?: {
    androidScheme?: string;
    iosScheme?: string;
  };
  plugins?: {
    SplashScreen?: {
      launchAutoHide?: boolean;
      backgroundColor?: string;
      showSpinner?: boolean;
    };
  };
  android?: {
    allowMixedContent?: boolean;
    backgroundColor?: string;
  };
  ios?: {
    backgroundColor?: string;
    contentInset?: string;
  };
}

const config: CapacitorConfig = {
  appId: 'com.rockhunterai.fieldscanner',
  appName: 'ROCK HUNTER AI',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#07090B',
      showSpinner: false,
    },
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#07090B',
  },
  ios: {
    backgroundColor: '#07090B',
    contentInset: 'always',
  },
};

export default config;
