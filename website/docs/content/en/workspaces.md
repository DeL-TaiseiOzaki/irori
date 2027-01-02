---
title: Vaults and workspaces
description: Open folders for your knowledge and combine them into a working environment.
---

## Add a vault

A **vault** is one knowledge base. You can open an existing Markdown folder or Git repository in its current location.

In an open workspace, choose **Add a vault** (+) on the left rail. Use the magnifying glass on the same rail or press `Ctrl+K` (`⌘K` on Mac) to search the current vault. From irori mode or Routines, search covers all the vaults in the workspace.

| Method             | Action                                                                       |
| ------------------ | ---------------------------------------------------------------------------- |
| Use a local folder | **Open a KB folder**, or **Add vault → Existing folder**                   |
| Clone from GitHub  | **Clone from GitHub**, then enter the **GitHub repository URL**              |
| Create a new one   | **Create new**, then enter a **Vault name**                                  |
| On an SSH host     | **From an SSH host**, then choose a folder there ([vaults on SSH hosts](ssh-hosts.md)) |

A cloned or new vault is saved in `~/irori`. **Details** lets you change the parent folder and the folder name; a name already taken gets a number. When cloning, it also lists the repository's branches, with the default branch chosen.

A new vault starts as a Git repository. **Details** can also [publish it to GitHub](git.md#section-6).

Each of these forms has **The layers this vault has**, under **Details** when you clone or create. Leave both Knowledge and Contents on for a knowledge base, or turn Knowledge off for a repository of code, whose files then show in Contents. A folder that is already a vault shows its name and layers on a card and is added as it declares them. You can change the choice later in the vault's settings; see [choosing a vault's layers](layers.md).

When you add to a workspace, you can also choose the folder or URL of a vault this computer already has. That vault joins without being cloned again.

## Create a workspace

A workspace is a selection of vaults to use together. On the [home](conversations.md#section-2), choose **+** below the vaults, then **Create workspace**, select its vaults, name it, and choose **Create and open**. A single vault added from the same **+** opens in a workspace of its own name.

The home lists every workspace with its vaults. Press its name to open it, or **Edit** beside the name to change its name and vaults.

For example, open personal notes, team meeting records, and organization materials together. Each folder and Git history stays independent. Use [irori mode](irori-mode.md) to see the whole workspace.

## Adjust names and appearance

Open **vault settings** from the **…** menu above the file tree to change its name, category, icon, and color. Pick personal, team or organization as the category, or type a name of your own, such as `Lab`. Categories other vaults of the workspace use are offered too. The category is kept in `.irori/scope.json`, so everyone who opens the knowledge base sees it. Changing appearance does not move files.

A choice in vault settings is saved as soon as you make it. A text field is saved when you press Enter or leave it, and Esc takes the change back. A ✓ marks the row that was saved.

In the left rail, right-click a vault and choose **New group** or **Move to "…"** to gather vaults into groups. Click a group to close or open it, and right-click it to **Rename** or **Ungroup** it. A closed group still shows a vault whose agent is working or waiting for approval. Groups are kept for each workspace on this computer.

**Take off the list** in **vault settings**, or a vault's remove button while you **Edit** a workspace on the home, takes the vault off this computer and out of every workspace. The workspace made when you added it goes too, unless you added other vaults to it. The folder stays unless you choose **Also move the folder to the trash**; adding the kept folder again brings the same vault back. To remove a workspace, choose **Remove registration** on the home, then **Close tab and remove** if it is open. Your note folders stay. See the [three layers](layers.md) before reorganizing a vault's contents.

## Several workspaces and windows

Workspaces open as tabs along the top of the window, several at once. **+** at the end of the tabs (**Open a workspace**) shows the home, and a workspace opened there becomes a new tab. One already open comes back where you left it: the same vault, note and view.

Agents keep running in tabs not on show. A tab shows a dot while an agent in it runs or waits for permission. Closing a tab stops the agents only that tab has open, so irori asks first.

**File → New Window** (Ctrl/Cmd+Shift+N) opens another window. On Windows the File menu opens from the title bar's **Menu** button; on macOS the Dock menu has it too. Each window has its own tabs, and closing one does not stop what another window has open.

With two or more workspaces open, drag a tab below the tabs, or out of the window, and let go once it says **Opens in a new window**: the workspace opens in a new window where you let go, on the vault and view it showed. Its agents keep running while it moves. If the tab on show has a terminal open, irori asks first and closes it. Drag a tab along the tabs and let go to change their order; a short line shows where it will go.

Right-click a tab for **Duplicate tab**, **Move tab to new window**, **Close tab**, **Close other tabs** and **Close tabs to the right**. **Duplicate tab** opens the same workspace in another tab: each tab keeps its own vault and view, while the workspace's agents and conversations are shared, so closing one of its tabs stops nothing another tab still has open.

Let go on the title bar of another irori window, where its tabs are, and the tab joins that window's tabs. While it is over them, its name shows where it will go. A window's only tab can be dragged too: moved onto another window's tabs, its window closes; let go anywhere else, nothing happens. Press Escape while dragging to put the tab back; letting go then does nothing.

## Change the order of the columns

Put the files, the page, the web pages, each agent column and the session board in any order. Drag a column by the grip that appears at its top edge under the pointer, or by an empty part of its bar. A line shows where it will go. Press Esc to put it back.

Click the grip, or focus it and press Enter, for **Move left**, **Move right** and **Reset the column order**. An unsent instruction, a running conversation, your place in a note and an open web page all stay as they are.

The order is kept once for this device and shared by every vault and window. irori mode keeps its own arrangement.

## Vaults side by side in lanes

Open up to three vaults from the same workspace side by side. Choose **Open a vault beside** at the top of the vault panel to add a lane on the right, or drag a vault from the rail onto the left or right half of a lane.

Use **Files**, **Page**, **Agents** and **Terminal** in each lane header to choose what that lane shows. In narrow lanes, hover over an icon for its name. The × in the header closes that lane. Its shell keeps running and appears again when you return to the vault.

Under **Settings → Terminal → Default local shell**, choose which shell to use the next time you open a local terminal. **Automatic** uses the first shell detected on this device. If your choice becomes unavailable, irori uses the same fallback. Running terminals keep their shell, and SSH terminals use the host's login shell.

Drag a note, file or folder from one Knowledge onto a folder of the other to move it. When links between it and the notes that stay would break, irori says how many and asks first. Images pasted into a note go with it, as do its comments. Opening a file in another lane moves editing focus there and keeps the lanes in place.

## Web pages and bookmarks

**Web pages** on the left rail opens Slack, your mail or any site beside your notes and agents. Type an address, or words to search for. Pages have tabs, and stay loaded while you look at something else. **Hand to** puts a page's text, a selection, a screenshot or the address in the agent's box.

To come back to a site with one press, open it and choose the star beside the address (**Add bookmark**), then give it a name. Bookmarks are in a line under the address. Those without room are in the **⌄** menu at its end.

- A bookmark opens its site in a tab of its own, and shows that tab again when you press it later. Slack comes back on the channel you left, without loading. Press the bookmark again there to go to the page you bookmarked.
- Each Slack workspace can have a bookmark of its own, and so can a single channel.
- Right-click a bookmark for **Edit**, **Move left**, **Move right** and **Delete**. The filled star of a bookmarked page edits or deletes its bookmark too.

A device keeps up to 100 bookmarks, shared by every workspace and window. They are not saved to GitHub with your environment, and **Sign out of every site** leaves them.
