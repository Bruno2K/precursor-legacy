const globals = require('globals');
module.exports = [
  {
    ignores: [
      'node_modules/**',
      '.local/**',
      'public/supervisor/assets/**',
      'public/atendente/assets/**',
      'private-exports/**',
    ],
  },
  {
    files: [
      'src/**/*.js',
      'lib/**/*.js',
      'routes/**/*.js',
      'database/*.js',
      'scripts/*.cjs',
      'test/*.cjs',
      '*.js',
      '*.cjs',
    ],
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 'latest', globals: globals.node },
    rules: {
      'no-undef': 'error',
      'no-unreachable': 'error',
      'no-constant-condition': 'error',
      'no-dupe-args': 'error',
      'no-async-promise-executor': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    files: ['public/*.js', 'public/ui/**/*.js', 'public/features/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      ecmaVersion: 'latest',
      globals: { ...globals.browser, LMLogout: 'readonly' },
    },
    rules: { 'no-undef': 'error', 'no-dupe-args': 'error', 'no-unreachable': 'error' },
  },
  {
    files: ['src/**/*.js', 'lib/**/*.js', 'database/*.js'],
    rules: {
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': ['error', { args: 'all', argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    files: ['public/ui/**/*.js', 'public/features/**/*.js'],
    rules: {
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': [
        'error',
        { args: 'after-used', argsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
];
