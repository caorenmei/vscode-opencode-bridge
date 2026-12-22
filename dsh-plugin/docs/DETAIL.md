# Agent Bridge

Agent Bridge connects a VS Code editor to DSH's main conversation composer.

## Use

1. Install and enable this bundle in DSH.
2. In VS Code, select the `DSH` radio option in the Agent Bridge panel.
3. In any VS Code workspace editor, press `Ctrl+Alt+K`.

The active DSH composer receives a native file chip whose label is relative to the receiving session's working directory when the file is inside it, starts with `~/` when the file is elsewhere under the user's home directory, and is the full absolute path otherwise. Its copied and sent form keeps the full Windows mention, followed by the selected line or line range. Existing draft text and reference chips are kept, and the message is not submitted.

The green dot beside `DSH` means a main conversation composer is ready to receive references. A grey dot means it is not ready. The reference does not need to belong to the DSH conversation's workspace. When several DSH windows are open, the most recently focused input is used. The bridge does not queue references: if DSH is closed or busy when you press the shortcut, the reference falls back to the clipboard and is not delivered later.

## Requirements

This bundle works with the DSH Web GUI served over HTTP on the local machine. It needs the Agent Bridge VS Code extension and a DSH browser session authenticated on that same local Host. The `file://`-loaded Electron shell is not supported by this bridge.

## Privacy

The bridge listens through DSH's existing local HTTP service. VS Code authenticates with a per-process random token stored in the local DSH discovery file; browser subscriptions use the existing DSH login. Reference text stays in memory until it is inserted or discarded.
