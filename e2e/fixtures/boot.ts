/**
 * End-to-end entry: replaces the Tauri backend with the fixture IPC, then
 * starts the real app. Served by Vite at /e2e/index.html; never bundled.
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { handle } from './ipc'

mockWindows(window.__window ?? 'main')
mockIPC(handle, { shouldMockEvents: true })
await import('../../src/main')
