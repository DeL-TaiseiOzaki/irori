import { z } from 'zod';
import {
  agentAccessModes,
  agentIds,
  lineSpacings,
  markdownFonts,
  pageMargins,
  textSizes,
  themes,
  type DeviceSettings,
} from './types';
import { agentEffort, agentModel, yourAiChoice } from './conversation';
import { mergeVaultModels } from './agent-effort';
import { skillAudience } from './skills';
import { languages } from './i18n';
import { routineRuntimeList } from './routines';
import { windowItemChoices } from './window-items';
import { laneLimit } from './lanes';
import { columnKey, columnOrderLimit } from './columns';
import { keptWebTab, webBookmark, webBookmarkLimit, webTabLimit } from './web-pages';

const scope = z.string().max(64);
const modelChoice = z
  .object({ model: agentModel.optional(), effort: agentEffort.optional() })
  .strict();
const vaultModel = z
  .object({ recent: modelChoice.optional(), fixed: modelChoice.nullable().optional() })
  .strict();
const laneParts = z.object({ files: z.boolean(), page: z.boolean(), agents: z.boolean() }).strict();

const deviceSettingsFields = {
  theme: z.enum(themes),
  language: z.enum(languages),
  markdownFont: z.enum(markdownFonts),
  pageMargins: z.enum(pageMargins),
  textSize: z.enum(textSizes),
  lineSpacing: z.enum(lineSpacings),
  editorAssistance: z.boolean(),
  propertiesFolded: z.boolean(),
  terminalShell: z
    .string()
    .max(4096)
    .refine((id) => !id.includes('\0')),
  automaticUpdateChecks: z.boolean(),
  hiddenFiles: z.boolean(),
  vaultAgent: z.boolean(),
  agentAccess: z.enum(agentAccessModes),
  // The pane library owns this format; it is stored as written and bounded.
  // Keys are the library's: its prefix, the group id and every panel id.
  layouts: z
    .record(z.string().max(160), z.string().max(4096))
    .refine((value) => Object.keys(value).length <= 200),
  skillAudiences: z
    .record(z.string().max(64), skillAudience)
    .refine((value) => Object.keys(value).length <= 500),
  // Each workspace's lanes as this device last showed them (ADR 089), by workspace ID.
  lanes: z
    .record(
      scope,
      z
        .object({
          lanes: z.array(scope).max(laneLimit),
          focus: scope,
          parts: z
            .record(scope, laneParts)
            .refine((value) => Object.keys(value).length <= laneLimit)
            .optional(),
        })
        .strict(),
    )
    .refine((value) => Object.keys(value).length <= 500),
  yourAi: yourAiChoice,
  vaultModels: z
    .record(z.templateLiteral([z.uuid(), ':', z.enum(agentIds)]), vaultModel)
    .refine((value) => Object.keys(value).length <= 500 * agentIds.length),
  routineRuntimes: routineRuntimeList,
  windowItems: windowItemChoices,
  setupDone: z.boolean(),
  // The workspace brought on show last (ADR 107), by ID.
  lastWorkspace: z.string().max(100),
  webTabs: z.array(keptWebTab).max(webTabLimit),
  webBookmarks: z.array(webBookmark).max(webBookmarkLimit),
  columnOrder: z.array(columnKey).max(columnOrderLimit),
};

/** Stored device preferences, with defaults for missing fields. */
export const deviceSettingsSchema = z.object({
  theme: deviceSettingsFields.theme.default('system'),
  language: deviceSettingsFields.language.default('en'),
  markdownFont: deviceSettingsFields.markdownFont.default('sans'),
  pageMargins: deviceSettingsFields.pageMargins.default('standard'),
  textSize: deviceSettingsFields.textSize.default('standard'),
  lineSpacing: deviceSettingsFields.lineSpacing.default('standard'),
  editorAssistance: deviceSettingsFields.editorAssistance.default(true),
  propertiesFolded: deviceSettingsFields.propertiesFolded.default(false),
  terminalShell: deviceSettingsFields.terminalShell.default(''),
  automaticUpdateChecks: deviceSettingsFields.automaticUpdateChecks.default(true),
  hiddenFiles: deviceSettingsFields.hiddenFiles.default(true),
  vaultAgent: deviceSettingsFields.vaultAgent.default(false),
  agentAccess: deviceSettingsFields.agentAccess.default('default'),
  layouts: deviceSettingsFields.layouts.default({}),
  skillAudiences: deviceSettingsFields.skillAudiences.default({}),
  lanes: deviceSettingsFields.lanes.default({}),
  vaultModels: deviceSettingsFields.vaultModels.default({}),
  // A CLI choice this version cannot read is the default one; the other settings stand.
  yourAi: deviceSettingsFields.yourAi
    .catch({ agent: 'claude', models: {} })
    .default({ agent: 'claude', models: {} }),
  routineRuntimes: deviceSettingsFields.routineRuntimes.default([]),
  windowItems: deviceSettingsFields.windowItems.default({}),
  setupDone: deviceSettingsFields.setupDone.default(false),
  lastWorkspace: deviceSettingsFields.lastWorkspace.catch('').default(''),
  // A page this version cannot read is not opened again; the other settings stand.
  webTabs: deviceSettingsFields.webTabs.catch([]).default([]),
  webBookmarks: deviceSettingsFields.webBookmarks.catch([]).default([]),
  columnOrder: deviceSettingsFields.columnOrder.catch([]).default([]),
});

/** Validated patch accepted across the renderer/host boundary. */
export const deviceSettingsPatchSchema = z.object(deviceSettingsFields).partial();

/** A fresh copy of the default device settings. */
export function defaultDeviceSettings(): DeviceSettings {
  return deviceSettingsSchema.parse({});
}

/**
 * A patch laid over device settings, as the device record keeps it: a value left undefined
 * stays as it was, and the choices kept per key (layouts, skill audiences, lanes, window items)
 * merge by key. The host stores this; the renderer shows it before the host answers.
 */
export function mergeDeviceSettings(
  current: DeviceSettings,
  patch: Partial<DeviceSettings>,
): DeviceSettings {
  const defined = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<DeviceSettings>;
  return {
    ...current,
    ...defined,
    layouts: { ...current.layouts, ...(patch.layouts ?? {}) },
    skillAudiences: { ...current.skillAudiences, ...(patch.skillAudiences ?? {}) },
    lanes: { ...current.lanes, ...(patch.lanes ?? {}) },
    vaultModels: mergeVaultModels(current.vaultModels, patch.vaultModels),
    windowItems: { ...current.windowItems, ...(patch.windowItems ?? {}) },
  };
}
