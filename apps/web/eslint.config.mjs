import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';
import jsxA11y from 'eslint-plugin-jsx-a11y';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    plugins: {
      'jsx-a11y': jsxA11y,
    },
    rules: {
      ...jsxA11y.configs.recommended.rules,
      // `_nome` = de propósito sem uso (ex.: tirar um campo do objeto).
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'jsx-a11y/anchor-is-valid': 'error',
      'jsx-a11y/no-autofocus': 'warn',
      'jsx-a11y/label-has-associated-control': [
        'error',
        // DateField é um campo de texto por dentro (components/ui/date-field.tsx).
        { required: { some: ['nesting', 'id'] }, controlComponents: ['DateField'] },
      ],
      // O que o efeito devolve vira a "limpeza" que o React chama depois. No
      // Chrome novo, `scrollIntoView()` devolve uma Promise e a tela quebrava
      // ("u is not a function"). Efeito sempre com corpo `{ }`.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.name=/^use(Layout)?Effect$/] > ArrowFunctionExpression[expression=true], CallExpression[callee.name=/^use(Layout)?Effect$/][arguments.0.type='Identifier']",
          message: 'Escreva o efeito com corpo { }: o que ele devolve vira a limpeza que o React chama.',
        },
      ],
    },
  },
  {
    // O zod do app vem de lib/zod.ts, que põe as mensagens padrão em português.
    files: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'crm/**/*.ts', 'fin/**/*.ts', 'lib/**/*.ts'],
    ignores: ['lib/zod.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: 'zod', message: "Importe de '@/lib/zod': as mensagens padrão saem em português." }] }],
    },
  },
];

export default eslintConfig;
