/**
 * What settings search finds: each section's settings, by i18n key. An
 * entry's `id` is the `data-setting` of the row it opens (a test checks every
 * one is rendered). Keywords are extra English words, matched in every
 * language as in Orca; they are search terms, never shown.
 */
import type { SectionId } from '../../../stores/settings'

/** One searchable setting: its row id, title and description keys, and extra words. */
export type SettingEntry = { id: string; title: string; description?: string; keywords?: string[] }

/** Settings sections that hold searchable rows. */
export type SearchableSection = Exclude<SectionId, 'start' | 'project'>

/** Each section's searchable rows, in the order they show. */
export const SETTING_ENTRIES: Partial<Record<SearchableSection, SettingEntry[]>> = {
  profile: [
    { id: 'fullName', title: 'settings.profile.fullName', keywords: ['name'] },
    {
      id: 'alias',
      title: 'settings.profile.alias',
      description: 'settings.profile.aliasHint',
      keywords: ['nickname']
    },
    { id: 'photo', title: 'settings.profile.choosePhoto', keywords: ['avatar', 'picture'] },
    {
      id: 'deleteAccount',
      title: 'settings.deleteAccount.button',
      description: 'settings.deleteAccount.body'
    }
  ],
  accounts: [
    { id: 'addAccount', title: 'accounts.add', description: 'settings.accounts.addBody' },
    { id: 'sharedConfig', title: 'shared.title' }
  ],
  appearance: [
    { id: 'theme', title: 'settings.theme', keywords: ['dark mode', 'light mode', 'colors'] },
    {
      id: 'appColors',
      title: 'settings.themes.title',
      description: 'settings.themes.description',
      keywords: ['theme', 'plugin', 'palette', 'syntax', 'orca']
    },
    {
      id: 'appIcon',
      title: 'settings.appIcon.title',
      description: 'settings.appIcon.description',
      keywords: ['dock', 'taskbar', 'logo']
    },
    { id: 'language', title: 'settings.language', keywords: ['locale', 'translation'] },
    { id: 'zoom', title: 'settings.uiZoom.title', keywords: ['scale', 'size'] },
    { id: 'pet', title: 'settings.pet.title', description: 'settings.pet.description' }
  ],
  chat: [
    {
      id: 'stopIdleAfter',
      title: 'settings.chat.stopIdleAfter',
      description: 'settings.chat.stopIdleAfterDescription',
      keywords: ['memory', 'sleep', 'hibernate']
    },
    {
      id: 'queueFollowUps',
      title: 'settings.chat.queueFollowUps',
      description: 'settings.chat.queueFollowUpsDescription',
      keywords: ['queue', 'steer', 'enter']
    },
    {
      id: 'continueAfterReset',
      title: 'settings.chat.continueAfterReset',
      description: 'settings.chat.continueAfterResetDescription',
      keywords: ['usage limit', 'resume']
    },
    {
      id: 'resumeAfterRestart',
      title: 'settings.chat.resumeAfterRestart',
      description: 'settings.chat.resumeAfterRestartDescription',
      keywords: ['crash', 'quit', 'continue']
    },
    {
      id: 'dictation',
      title: 'speech.title',
      description: 'speech.description',
      keywords: ['voice', 'microphone', 'speech', 'parakeet', 'whisper']
    },
    {
      id: 'matchTerminal',
      title: 'settings.chat.matchTerminal',
      description: 'settings.chat.matchTerminalDescription'
    },
    {
      id: 'contrast',
      title: 'settings.chat.contrast',
      description: 'settings.chat.contrastDescription'
    },
    { id: 'textSize', title: 'settings.chat.textSize', keywords: ['font size'] },
    {
      id: 'codeTextSize',
      title: 'settings.chat.codeTextSize',
      description: 'settings.chat.codeTextSizeDescription'
    },
    {
      id: 'lineHeight',
      title: 'settings.chat.lineHeight',
      description: 'settings.chat.lineHeightDescription'
    },
    { id: 'width', title: 'settings.chat.width', description: 'settings.chat.widthDescription' },
    {
      id: 'reset',
      title: 'settings.chat.resetTitle',
      description: 'settings.chat.resetDescription'
    },
    {
      id: 'fontFamily',
      title: 'settings.chat.fontFamily',
      description: 'settings.chat.fontFamilyDescription',
      keywords: ['typeface']
    }
  ],
  terminal: [
    {
      id: 'terminalColors',
      title: 'settings.terminal.colors',
      description: 'settings.terminal.colorsDescription',
      keywords: ['theme', 'palette', 'ansi', 'ghostty', 'warp', 'import']
    },
    {
      id: 'shellHistory',
      title: 'settings.terminal.history',
      description: 'settings.terminal.historyDescription',
      keywords: ['zsh', 'bash', 'fish', 'commands']
    },
    {
      id: 'keepRunning',
      title: 'settings.terminal.keep',
      description: 'settings.terminal.keepDescription',
      keywords: ['background', 'quit', 'daemon', 'agents', 'close']
    },
    {
      id: 'nexumCommand',
      title: 'settings.terminal.command',
      description: 'settings.terminal.commandDescription',
      keywords: ['cli', 'path', 'install', 'script']
    }
  ],
  editor: [
    {
      id: 'autosave',
      title: 'settings.editor.autosave',
      description: 'settings.editor.autosaveBody',
      keywords: ['save', 'typing', 'file']
    },
    {
      id: 'wordWrap',
      title: 'settings.editor.wordWrap',
      description: 'settings.editor.wordWrapBody',
      keywords: ['lines', 'long']
    },
    {
      id: 'vim',
      title: 'settings.editor.vim',
      description: 'settings.editor.vimBody',
      keywords: ['keybindings', 'vi', 'modal']
    },
    {
      id: 'blame',
      title: 'settings.editor.blame',
      description: 'settings.editor.blameBody',
      keywords: ['git', 'author', 'commit']
    },
    {
      id: 'editor',
      title: 'settings.sections.editor',
      description: 'settings.editor.body',
      keywords: ['vscode', 'cursor', 'zed', 'open in']
    }
  ],
  integrations: [
    { id: 'github', title: 'issues.sources.github', description: 'settings.integrations.github' },
    { id: 'gitlab', title: 'issues.sources.gitlab', description: 'settings.integrations.gitlab' },
    {
      id: 'linear',
      title: 'issues.sources.linear',
      description: 'settings.integrations.linear',
      keywords: ['issues', 'api key']
    },
    {
      id: 'jira',
      title: 'issues.sources.jira',
      description: 'settings.integrations.jira',
      keywords: ['atlassian', 'issues', 'token']
    }
  ],
  mcp: [
    {
      id: 'mcp',
      title: 'settings.sections.mcp',
      description: 'mcp.intro',
      keywords: ['tools', 'connectors', 'server']
    }
  ],
  ssh: [
    {
      id: 'sshHosts',
      title: 'ssh.hosts',
      description: 'settings.ssh.body',
      keywords: ['remote', 'server', 'host']
    },
    { id: 'systemSsh', title: 'settings.ssh.system', description: 'settings.ssh.systemBody' },
    { id: 'sshReconnect', title: 'ssh.reconnect', description: 'ssh.reconnectBody' }
  ],
  browser: [
    {
      id: 'profiles',
      title: 'settings.browser.profiles',
      description: 'settings.browser.profilesBody',
      keywords: ['account', 'sign in']
    },
    {
      id: 'clear',
      title: 'settings.browser.clear',
      keywords: ['sign out', 'privacy', 'history']
    },
    { id: 'search', title: 'settings.browser.search', keywords: ['google', 'duckduckgo', 'kagi'] },
    { id: 'free', title: 'settings.browser.free', keywords: ['memory', 'sleep'] },
    { id: 'links', title: 'settings.browser.links', keywords: ['url', 'popover'] }
  ],
  passwords: [
    {
      id: 'saved',
      title: 'settings.passwords.saved',
      description: 'settings.passwords.savedBody',
      keywords: ['credentials', 'username', 'csv', 'import']
    },
    {
      id: 'offer',
      title: 'settings.passwords.offer',
      description: 'settings.passwords.offerBody',
      keywords: ['autofill', 'never']
    },
    {
      id: 'sync',
      title: 'settings.passwords.sync',
      description: 'settings.passwords.syncBody',
      keywords: ['devices', 'encrypted']
    },
    {
      id: 'all',
      title: 'settings.passwords.all',
      description: 'settings.passwords.allBody',
      keywords: ['export', 'csv', 'delete']
    }
  ],
  cleanup: [
    {
      id: 'cleanup-merged',
      title: 'cleanup.rule.merged',
      description: 'cleanup.rule.mergedHint',
      keywords: ['delete', 'disk space', 'auto']
    },
    { id: 'cleanup-unchanged', title: 'cleanup.rule.unchanged' },
    { id: 'cleanup-inactive', title: 'cleanup.rule.inactive', keywords: ['idle', 'old'] },
    {
      id: 'cleanup-ignored',
      title: 'cleanup.ignored',
      description: 'cleanup.ignoredHint',
      keywords: ['gitignore', 'env']
    }
  ],
  notifications: [
    { id: 'reply', title: 'notify.reply', description: 'notify.replyHint' },
    { id: 'permission', title: 'notify.permission', description: 'notify.permissionHint' },
    { id: 'failure', title: 'notify.failure', description: 'notify.failureHint' },
    {
      id: 'near',
      title: 'notify.near',
      description: 'notify.nearHint',
      keywords: ['80%', 'usage']
    },
    { id: 'terminal', title: 'notify.terminal', description: 'notify.terminalHint' },
    { id: 'queued', title: 'notify.queued', description: 'notify.queuedHint' },
    {
      id: 'volume',
      title: 'notify.volume',
      description: 'notify.volumeHint',
      keywords: ['sound', 'mp3', 'wav']
    },
    { id: 'computers', title: 'notify.computers', keywords: ['ssh', 'mute'] },
    { id: 'quietViewed', title: 'notify.quietViewed', description: 'notify.quietViewedHint' },
    { id: 'quietInFront', title: 'notify.quietInFront', description: 'notify.quietInFrontHint' },
    {
      id: 'dockBadge',
      title: 'activity.dockBadge',
      description: 'activity.dockBadgeDescription'
    }
  ],
  shortcuts: [{ id: 'shortcuts', title: 'keys.title', description: 'keys.stay' }],
  usage: [{ id: 'liveUsage', title: 'usage.live', description: 'usage.liveHint' }],
  privacy: [
    { id: 'share', title: 'settings.privacy.share', description: 'settings.privacy.shareBody' },
    { id: 'installId', title: 'settings.privacy.id' }
  ],
  updates: [
    { id: 'updateMode', title: 'updates.mode.title', keywords: ['auto update', 'off'] },
    { id: 'updateWait', title: 'updates.wait.title', keywords: ['delay', 'days'] },
    { id: 'checkUpdates', title: 'updates.menu', description: 'settings.updates.body' }
  ],
  about: [{ id: 'credits', title: 'settings.about.credits', keywords: ['licenses'] }]
}
