import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const require = createRequire(import.meta.url)
const { signMacApp } = require('../packaging/mac-sign.js')

const projectRoot = path.resolve(import.meta.dirname, '../..')
const appPath = '/tmp/Cherry Studio.app'

describe('macOS signing policy', () => {
  it('allows microphone capture in hardened Electron processes', () => {
    const builder = parse(readFileSync(path.join(projectRoot, 'electron-builder.yml'), 'utf8'))
    const entitlements = readFileSync(path.join(projectRoot, builder.mac.entitlementsInherit), 'utf8')

    expect(entitlements).toMatch(/<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\s*\/>/)
    expect(builder.mac.extendInfo.NSMicrophoneUsageDescription).toEqual(expect.any(String))
    expect(builder.mac.extendInfo.NSMicrophoneUsageDescription.trim()).not.toBe('')
  })

  it('declares macOS privacy access required by local MCP servers', () => {
    const builder = parse(readFileSync(path.join(projectRoot, 'electron-builder.yml'), 'utf8'))
    const mainEntitlements = readFileSync(
      path.join(projectRoot, builder.mac.entitlements ?? 'build/entitlements.mac.plist'),
      'utf8'
    )
    const inheritedEntitlements = readFileSync(path.join(projectRoot, builder.mac.entitlementsInherit), 'utf8')

    for (const key of [
      'NSCalendarsUsageDescription',
      'NSCalendarsFullAccessUsageDescription',
      'NSCalendarsWriteOnlyAccessUsageDescription',
      'NSRemindersUsageDescription',
      'NSRemindersFullAccessUsageDescription',
      'NSAppleEventsUsageDescription'
    ]) {
      expect(builder.mac.extendInfo[key]).toEqual(expect.any(String))
      expect(builder.mac.extendInfo[key].trim()).not.toBe('')
    }

    for (const entitlements of [mainEntitlements, inheritedEntitlements]) {
      expect(entitlements).toMatch(/<key>com\.apple\.security\.personal-information\.calendars<\/key>\s*<true\s*\/>/)
      expect(entitlements).toMatch(/<key>com\.apple\.security\.automation\.apple-events<\/key>\s*<true\s*\/>/)
    }
  })

  it('delegates the complete electron-builder signing configuration through osx-sign', async () => {
    const originalOptionsForFile: (filePath: string) => Record<string, unknown> = () => ({
      entitlements: 'build/entitlements.mac.plist',
      hardenedRuntime: true,
      timestamp: 'https://timestamp.apple.com'
    })
    const configuration = {
      app: appPath,
      identity: 'Developer ID Application: Cherry Studio',
      identityValidation: false,
      optionsForFile: originalOptionsForFile,
      platform: 'darwin',
      strictVerify: true
    }
    let receivedConfiguration: typeof configuration | undefined

    await signMacApp(configuration, async (options: typeof configuration) => {
      receivedConfiguration = options
    })

    expect(receivedConfiguration).toMatchObject({
      app: appPath,
      identity: configuration.identity,
      identityValidation: false,
      platform: 'darwin',
      strictVerify: true
    })
    expect(receivedConfiguration?.optionsForFile).not.toBe(originalOptionsForFile)
    expect(receivedConfiguration?.optionsForFile('/tmp/app')).toEqual(originalOptionsForFile('/tmp/app'))
  })

  it('wires the custom signer without weakening the inherited Electron policy', () => {
    const builder = parse(readFileSync(path.join(projectRoot, 'electron-builder.yml'), 'utf8')) as {
      mac: { entitlementsInherit?: string; sign?: string; signIgnore?: string | string[] }
    }
    const manifest = JSON.parse(readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as {
      devDependencies: Record<string, string>
    }

    expect(builder.mac).toMatchObject({
      entitlementsInherit: 'build/entitlements.mac.plist',
      sign: 'scripts/packaging/mac-sign.js'
    })
    expect(builder.mac.signIgnore).toBeUndefined()
    expect(manifest.devDependencies['@electron/osx-sign']).toBe('1.3.3')
  })
})
