import * as vscode from 'vscode';
import * as path from 'path';

function generateReference(editor: vscode.TextEditor): { reference: string | null; error?: string } {
    const document = editor.document;
    const selection = editor.selection;
    
    // Guard against untitled documents
    if (document.isUntitled) {
        return { reference: null, error: 'Cannot reference unsaved files' };
    }

    // Read configuration to determine path format
    const useAbsolutePath = vscode.workspace.getConfiguration('copyLineReference').get<boolean>('useAbsolutePath', false);
    
    // Generate path based on configuration
    let filePath: string;
    if (useAbsolutePath) {
        filePath = document.uri.fsPath;
    } else {
        // Relative path mode requires workspace
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
        if (!workspaceFolder) {
            return { reference: null, error: 'File is not in a workspace' };
        }
        filePath = path.relative(workspaceFolder.uri.fsPath, document.fileName);
    }
    
    // Only include line numbers if there's actual text selected
    if (!selection.isEmpty) {
        let startLine = selection.start.line + 1;
        let endLine = selection.end.line + 1;
        
        if (startLine === endLine) {
            return { reference: `@${filePath}#L${startLine}` };
        } else {
            return { reference: `@${filePath}#L${startLine}-${endLine}` };
        }
    }
    
    // No text selected - return file path only
    return { reference: `@${filePath}` };
}

function findSideTarget(): { editor?: vscode.TextEditor, terminal?: vscode.Terminal } {
    const visibleEditors = vscode.window.visibleTextEditors;
    const activeEditor = vscode.window.activeTextEditor;
    const activeTerminal = vscode.window.activeTerminal;
    
    // First try to find a side editor
    if (activeEditor && visibleEditors.length >= 2) {
        const sideEditor = visibleEditors.find(editor => editor !== activeEditor);
        if (sideEditor) {
            return { editor: sideEditor };
        }
    }
    
    // If no side editor, check if there's an active terminal
    if (activeTerminal) {
        return { terminal: activeTerminal };
    }
    
    return {};
}

function getSmartInsertionText(editor: vscode.TextEditor, reference: string): { text: string, newPosition?: vscode.Position } {
    const document = editor.document;
    const position = editor.selection.active;
    const line = document.lineAt(position.line);
    const lineText = line.text;
    
    // Case 1: Cursor is on a blank line (empty or only whitespace)
    if (lineText.trim() === '') {
        return { text: reference + ' ' };
    }
    
    const charAtCursor = position.character;
    const charBefore = charAtCursor > 0 ? lineText[charAtCursor - 1] : '';
    const charAfter = charAtCursor < lineText.length ? lineText[charAtCursor] : '';
    
    // Case 2: Cursor is in the middle of a word - move to end of word first
    if (charAfter && charAfter.match(/\w/)) {
        // Find the end of the current word
        let wordEnd = charAtCursor;
        while (wordEnd < lineText.length && lineText[wordEnd].match(/\w/)) {
            wordEnd++;
        }
        
        const newPosition = new vscode.Position(position.line, wordEnd);
        const needsSpaceBefore = wordEnd > 0 && !lineText[wordEnd - 1].match(/\s/);
        const needsSpaceAfter = wordEnd < lineText.length && !lineText[wordEnd].match(/\s/);
        
        let text = '';
        if (needsSpaceBefore) text += ' ';
        text += reference;
        if (needsSpaceAfter) text += ' ';
        else text += ' '; // Always add space after for typing
        
        return { text, newPosition };
    }
    
    // Case 3: Cursor is at end of word or after text
    const needsSpaceBefore = charBefore && !charBefore.match(/\s/);
    const needsSpaceAfter = charAfter && !charAfter.match(/\s/);
    
    let text = '';
    if (needsSpaceBefore) text += ' ';
    text += reference;
    if (needsSpaceAfter) text += ' ';
    else text += ' '; // Always add space after for typing
    
    return { text };
}

export function activate(context: vscode.ExtensionContext) {
    const copyDisposable = vscode.commands.registerCommand('copyLineReference.copyReference', () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('No active editor found');
            return;
        }

        const result = generateReference(editor);
        if (!result.reference) {
            vscode.window.showWarningMessage(result.error || 'Cannot generate reference for this file');
            return;
        }

        vscode.env.clipboard.writeText(result.reference);
        vscode.window.showInformationMessage(`Copied: ${result.reference}`);
    });

    const insertDisposable = vscode.commands.registerCommand('copyLineReference.insertReferenceToSide', () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('No active editor found');
            return;
        }

        const result = generateReference(editor);
        if (!result.reference) {
            vscode.window.showWarningMessage(result.error || 'Cannot generate reference for this file');
            return;
        }

        const target = findSideTarget();
        
        if (target.editor) {
            // Insert into side editor with smart logic
            const insertion = getSmartInsertionText(target.editor, result.reference);
            
            target.editor.edit(editBuilder => {
                if (insertion.newPosition) {
                    editBuilder.insert(insertion.newPosition, insertion.text);
                } else {
                    editBuilder.insert(target.editor!.selection.active, insertion.text);
                }
            }).then(() => {
                if (insertion.newPosition) {
                    const newCursorPos = new vscode.Position(
                        insertion.newPosition.line,
                        insertion.newPosition.character + insertion.text.length
                    );
                    target.editor!.selection = new vscode.Selection(newCursorPos, newCursorPos);
                }
                vscode.window.showInformationMessage(`Inserted: ${result.reference}`);
            });
        } else if (target.terminal) {
            // Insert into active terminal (simple append with space)
            target.terminal.sendText(result.reference + ' ', false);
            vscode.window.showInformationMessage(`Sent to terminal: ${result.reference}`);
        } else {
            vscode.window.showWarningMessage('No side editor or active terminal found. Split the editor or open a terminal.');
            return;
        }
    });

    context.subscriptions.push(copyDisposable, insertDisposable);
}

export function deactivate() {}
