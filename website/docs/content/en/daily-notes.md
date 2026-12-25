---
title: Daily notes
description: Open a dated note in a chosen location using your own template.
---

## Set the destination

1. Open **Vault settings** from the vault menu and scroll to **Notes**. This section is available in vaults with Knowledge.
2. Set the **Default folder for new notes** relative to the vault root. Leave it empty for `Notes` inside Knowledge. Enter `.` for the root when the root belongs to Knowledge. Creating a note from a specific folder's menu takes precedence.
3. Turn on **Enable daily notes**. Enter a **Daily note path pattern**, such as `Knowledge_Base/journal/{{yyyy}}/{{date}}.md`. Check the dated preview under **Today’s path**.
4. Optionally choose an existing Markdown file in Knowledge or Schema as the **Template**. Each field saves when you press Enter or leave it. Turning daily notes off clears the pattern and template setting. It leaves your existing notes and the template file in place.

These settings live in the vault's `.irori/notes.json` and can be shared with others who use that vault. This example places dated notes in a folder for each year.

```json
{
  "schemaVersion": 1,
  "newNoteDirectory": "Knowledge_Base/journal",
  "daily": {
    "path": "Knowledge_Base/journal/{{yyyy}}/{{date}}.md",
    "template": ".irori/templates/daily.md"
  }
}
```

Destinations belong in Knowledge. Correct a mistyped pattern under **Notes**. A broken daily pattern leaves a valid default folder for new notes in effect. If the JSON syntax or version is invalid, correct the file named in the warning. Check the destination in the new note dialog before creating a note.

## Write a template

`{{date}}` becomes `yyyy-MM-dd`. `{{yyyy}}`, `{{MM}}`, and `{{dd}}` become the year, month, and day, using your computer's local date. `{{datetime}}` also includes the time and UTC offset.

```markdown
# {{date}}

## Today's record

## Next steps
```

## Open today's note

**Today's note** appears when the vault declares daily notes. Choose it to open that day's file. If the file does not exist, irori creates it from the template.

An existing note is never overwritten with the template. Without a template, a new note starts with a date heading. Edit and save it like any [other note](notes.md).
