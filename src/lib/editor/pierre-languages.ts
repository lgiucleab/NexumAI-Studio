/**
 * Orca's pierre-only Monaco languages (Lean, CMake, Groovy, Make, Nim, Typst, Zig): Monaco has
 * no tokenizer for them, so each gets a lazy pierre tokens provider. Other languages keep Monaco's.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type * as Monaco from 'monaco-editor'
import type { Lang } from '@pierre/highlights/core'

type MonacoModule = Pick<typeof Monaco, 'languages'>

export type PierreLanguageRegistration = {
  language: Monaco.languages.ILanguageExtensionPoint
  pierreLang: Lang
  configuration?: Monaco.languages.LanguageConfiguration
  mapTokenName?: (tokenName: string) => string
}

export function registerPierreLanguage(
  monaco: MonacoModule,
  registration: PierreLanguageRegistration
): void {
  const languageAlreadyRegistered = monaco.languages
    .getLanguages()
    .some((language) => language.id === registration.language.id)
  if (languageAlreadyRegistered) {
    return
  }

  monaco.languages.register(registration.language)
  if (registration.configuration) {
    monaco.languages.setLanguageConfiguration(registration.language.id, registration.configuration)
  }

  let tokensProviderPromise: Promise<Monaco.languages.TokensProvider> | undefined
  monaco.languages.registerTokensProviderFactory(registration.language.id, {
    create: () => {
      tokensProviderPromise ??= import('./pierre-token-provider')
        .then(({ createPierreTokensProvider, defaultPierreScopeMapper }) =>
          createPierreTokensProvider(
            registration.pierreLang,
            registration.mapTokenName ?? defaultPierreScopeMapper(registration.language.id)
          )
        )
        .catch((error: unknown) => {
          tokensProviderPromise = undefined
          throw error
        })
      return tokensProviderPromise
    }
  })
}

const NIM_LANGUAGE_ID = 'nim'

const nimLanguageConfiguration: Monaco.languages.LanguageConfiguration = {
  comments: {
    lineComment: '#',
    blockComment: ['#[', ']#']
  },
  brackets: [
    ['{', '}'],
    ['[', ']'],
    ['(', ')']
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' },
    { open: "'", close: "'" }
  ],
  surroundingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' },
    { open: "'", close: "'" }
  ]
}

const TYPST_LANGUAGE_ID = 'typst'

const typstLanguageConfiguration: Monaco.languages.LanguageConfiguration = {
  comments: {
    lineComment: '//',
    blockComment: ['/*', '*/']
  },
  brackets: [
    ['{', '}'],
    ['[', ']'],
    ['(', ')']
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' }
  ],
  surroundingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' }
  ]
}

/** The languages, as Orca registers them. */
export const PIERRE_LANGUAGES: PierreLanguageRegistration[] = [
  {
    language: {
      id: 'lean',
      extensions: ['.lean'],
      aliases: ['Lean 4', 'Lean', 'lean', 'lean4']
    },
    pierreLang: 'lean'
  },
  {
    language: {
      id: 'cmake',
      filenames: ['CMakeLists.txt'],
      aliases: ['CMake', 'cmake']
    },
    pierreLang: 'cmake',
    configuration: {
      comments: { lineComment: '#', blockComment: ['#[[', ']]'] },
      brackets: [['(', ')']],
      autoClosingPairs: [
        { open: '(', close: ')' },
        { open: '"', close: '"', notIn: ['string', 'comment'] }
      ]
    }
  },
  {
    language: {
      id: 'groovy',
      extensions: ['.groovy', '.gvy', '.gy', '.gsh', '.gradle', '.jenkinsfile'],
      filenames: ['Jenkinsfile'],
      aliases: ['Groovy', 'groovy']
    },
    pierreLang: 'groovy',
    configuration: {
      comments: { lineComment: '//', blockComment: ['/*', '*/'] },
      brackets: [
        ['{', '}'],
        ['[', ']'],
        ['(', ')']
      ],
      autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"', notIn: ['string', 'comment'] },
        { open: "'", close: "'", notIn: ['string', 'comment'] }
      ]
    }
  },
  {
    language: {
      id: 'makefile',
      extensions: ['.mk', '.make'],
      filenames: ['Makefile', 'GNUmakefile'],
      aliases: ['Makefile', 'make']
    },
    pierreLang: 'make',
    configuration: {
      comments: { lineComment: '#' },
      brackets: [
        ['(', ')'],
        ['{', '}'],
        ['[', ']']
      ],
      surroundingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"' },
        { open: "'", close: "'" },
        { open: '`', close: '`' }
      ]
    }
  },
  {
    language: {
      id: NIM_LANGUAGE_ID,
      extensions: ['.nim', '.nims', '.nimble'],
      aliases: ['Nim', 'nim']
    },
    pierreLang: 'nim',
    configuration: nimLanguageConfiguration
  },
  {
    language: {
      id: TYPST_LANGUAGE_ID,
      extensions: ['.typ'],
      aliases: ['Typst', 'typst']
    },
    pierreLang: 'typst',
    configuration: typstLanguageConfiguration
  },
  {
    language: { id: 'zig', extensions: ['.zig'], aliases: ['Zig', 'zig'] },
    pierreLang: 'zig',
    configuration: {
      comments: { lineComment: '//' },
      brackets: [
        ['{', '}'],
        ['[', ']'],
        ['(', ')']
      ],
      autoClosingPairs: [
        { open: '{', close: '}' },
        { open: '[', close: ']' },
        { open: '(', close: ')' },
        { open: '"', close: '"', notIn: ['string', 'comment'] },
        { open: "'", close: "'", notIn: ['string', 'comment'] }
      ]
    }
  }
]

/** Registers every language in PIERRE_LANGUAGES with Monaco. */
export function registerPierreLanguages(monaco: MonacoModule): void {
  for (const registration of PIERRE_LANGUAGES) {
    registerPierreLanguage(monaco, registration)
  }
}
