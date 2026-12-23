// https://docs.expo.dev/guides/using-eslint/
const { readdirSync } = require('fs');
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const features = readdirSync('./src/features', { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

// Who may use whose code (docs/architecture.md, section 3), from the bottom up:
// ui and shared, then features, then voice, then scene, then screens, then app.
const zones = [
  ...features.map((name) => ({
    target: `./src/features/${name}`,
    from: './src/features',
    except: [`./${name}`],
    message: 'A feature never uses another feature. What two need goes in src/shared.',
  })),
  {
    target: ['./src/shared', './src/ui'],
    from: ['./src/features', './src/voice', './src/scene', './src/screens', './src/app'],
    message: 'Shared code knows no feature and no screen.',
  },
  {
    target: './src/features',
    from: ['./src/voice', './src/scene', './src/screens', './src/app'],
    message: 'A feature knows no screen, and is told what was asked for: it does not listen.',
  },
  { target: './src/screens', from: './src/app', message: 'A route shows a screen, never the other way round.' },
  {
    target: './src/voice',
    from: ['./src/scene', './src/screens', './src/app'],
    message: 'The voice says what was asked for, not what is on.',
  },
  { target: './src/scene', from: ['./src/screens', './src/app'], message: 'The scene knows no screen.' },
  {
    target: [
      './src/shared',
      './src/ui',
      './src/features',
      './src/voice',
      './src/scene',
      './src/screens',
      './src/app/*.tsx',
      './src/app/!(api)/**/*',
    ],
    from: './src/server',
    message: 'The back end holds the keys: only the routes in src/app/api use it.',
  },
];

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: { 'import/no-restricted-paths': ['error', { zones }] },
  },
  {
    // Business logic runs without a phone, so that it can be tested without one.
    files: ['src/features/*/rules.ts', 'src/scene/**/*.ts', 'src/voice/listener.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(react|react-native|expo)([-/].*)?$|modules/ar-camera',
              message: 'No React, Expo or camera in the rules: they are handed what they need.',
            },
          ],
        },
      ],
    },
  },
]);
