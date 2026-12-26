/**
 * What settings search finds: each page's settings, by i18n key. An
 * entry's `id` is the `data-setting` of the row it opens (a test checks every
 * one is rendered). Keywords are extra English words, matched in every
 * language as in Orca; they are search terms, never shown.
 */
import type { SectionId } from '../../../stores/settings'
import { CODE_ENTRIES } from './codeEntries'

/** One searchable setting: its row id, title and description keys, and extra words. */
export type SettingEntry = { id: string; title: string; description?: string; keywords?: string[] }

/** Settings sections that hold searchable rows. */
export type SearchableSection = Exclude<SectionId, 'start' | 'project'>

/** Each section's searchable rows, in the order they show. */
export const SETTING_ENTRIES: Partial<Record<SearchableSection, SettingEntry[]>> = {
  general: [
    { id: 'fullName', title: 'settings.profile.fullName', keywords: ['name'] },
    { id: 'language', title: 'settings.language', keywords: ['locale', 'translation'] },
    {
      id: 'keepRunning',
      title: 'settings.terminal.keep',
      description: 'settings.terminal.keepDescription',
      keywords: ['background', 'quit', 'daemon', 'agents', 'close']
    },
    { id: 'updateMode', title: 'updates.mode.title', keywords: ['auto update', 'off'] },
    {
      id: 'updateAgents',
      title: 'updates.agents.title',
      description: 'updates.agents.hint',
      keywords: ['models', 'claude code', 'codex', 'cli', 'version']
    },
    { id: 'photo', title: 'settings.profile.photo', keywords: ['avatar', 'picture'] },
    {
      id: 'alias',
      title: 'settings.profile.alias',
      description: 'settings.profile.aliasHint',
      keywords: ['nickname']
    },
    { id: 'updateWait', title: 'updates.wait.title', keywords: ['delay', 'days'] },
    {
      id: 'nexumCommand',
      title: 'settings.terminal.command',
      description: 'settings.terminal.commandDescription',
      keywords: ['cli', 'path', 'install', 'script']
    }
  ],
  appearance: [
    { id: 'theme', title: 'settings.theme', keywords: ['dark mode', 'light mode', 'colors'] },
    {
      id: 'appColors',
      title: 'settings.themes.title',
      description: 'settings.themes.description',
      keywords: ['theme', 'plugin', 'palette', 'syntax', 'orca']
    },
    { id: 'zoom', title: 'settings.uiZoom.title', keywords: ['scale', 'size'] },
    { id: 'textSize', title: 'settings.chat.size', keywords: ['font size'] },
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
    {
      id: 'fontFamily',
      title: 'settings.chat.fontFamily',
      description: 'settings.chat.fontFamilyDescription',
      keywords: ['typeface']
    },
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
      id: 'terminalColors',
      title: 'settings.terminal.colorsTitle',
      description: 'settings.terminal.colorsDescription',
      keywords: ['theme', 'palette', 'ansi', 'ghostty', 'warp', 'import']
    },
    {
      id: 'appIcon',
      title: 'settings.appIcon.title',
      description: 'settings.appIcon.description',
      keywords: ['dock', 'taskbar', 'logo']
    },
    {
      id: 'statusBar',
      title: 'statusBar.settings.title',
      description: 'statusBar.settings.description'
    },
    { id: 'pet', title: 'settings.pet.title', description: 'settings.pet.description' }
  ],
  accounts: [
    { id: 'addAccount', title: 'accounts.add' },
    {
      id: 'agents',
      title: 'settings.agents.title',
      description: 'settings.agents.hint',
      keywords: ['install', 'update', 'version']
    },
    { id: 'euroRate', title: 'limits.rateLabel', description: 'limits.rateHint' },
    { id: 'liveUsage', title: 'usage.live', description: 'usage.liveHint' },
    { id: 'sharedConfig', title: 'shared.title' }
  ],
  chat: [
    {
      id: 'toolDetail',
      title: 'settings.chat.toolDetail',
      description: 'settings.chat.toolDetailDescription',
      keywords: ['steps', 'tools', 'hide']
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
      id: 'writeTitles',
      title: 'settings.chat.writeTitles',
      description: 'settings.chat.writeTitlesDescription',
      keywords: ['name', 'rename']
    },
    {
      id: 'writer',
      title: 'settings.chat.writer',
      description: 'settings.chat.writerDescription',
      keywords: ['commit message', 'pull request', 'summary', 'title']
    },
    {
      id: 'dictation',
      title: 'speech.title',
      description: 'speech.description',
      keywords: ['voice', 'microphone', 'speech', 'parakeet', 'whisper']
    },
    {
      id: 'stopIdleAfter',
      title: 'settings.chat.stopIdleAfter',
      description: 'settings.chat.stopIdleAfterDescription',
      keywords: ['memory', 'sleep', 'hibernate']
    }
  ],
  notifications: [
    { id: 'sound', title: 'notify.sound', keywords: ['mp3', 'wav'] },
    { id: 'soundEach', title: 'notify.soundEach' },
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
  connections: [
    { id: 'github', title: 'issues.sources.github', description: 'settings.integrations.work' },
    { id: 'gitlab', title: 'issues.sources.gitlab', description: 'settings.integrations.work' },
    {
      id: 'linear',
      title: 'issues.sources.linear',
      description: 'settings.integrations.work',
      keywords: ['issues', 'api key']
    },
    {
      id: 'jira',
      title: 'issues.sources.jira',
      description: 'settings.integrations.work',
      keywords: ['atlassian', 'issues', 'token']
    },
    {
      id: 'mcp',
      title: 'settings.mcpTitle',
      description: 'mcp.noneHint',
      keywords: ['tools', 'connectors', 'server']
    },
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
    { id: 'links', title: 'settings.browser.links', keywords: ['url', 'popover'] },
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
  code: CODE_ENTRIES,
  shortcuts: [
    { id: 'shortcuts', title: 'keys.title', description: 'keys.stay' },
    { id: 'keysFile', title: 'keys.file', keywords: ['json'] },
    { id: 'keysReset', title: 'keys.resetAll' }
  ],
  sync: [
    {
      id: 'phone',
      title: 'settings.phone.title',
      description: 'settings.phone.hint',
      keywords: ['mobile', 'telegram']
    },
    {
      id: 'hidePersonal',
      title: 'settings.privacy.hide',
      description: 'settings.privacy.hideBody'
    },
    { id: 'share', title: 'settings.privacy.share', description: 'settings.privacy.shareBody' },
    { id: 'installId', title: 'settings.privacy.id' },
    {
      id: 'deleteAccount',
      title: 'settings.deleteAccount.button',
      description: 'settings.deleteAccount.body'
    }
  ],
  about: [
    { id: 'checkUpdates', title: 'updates.menu', description: 'settings.updates.body' },
    { id: 'credits', title: 'settings.about.credits', keywords: ['licenses'] }
  ]
}
