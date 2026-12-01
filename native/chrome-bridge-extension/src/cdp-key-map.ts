// macOS Chrome routes editing keys through NSResponder commands on Input.dispatchKeyEvent.
export const MAC_KEY_COMMANDS: Record<
  string,
  { code: string; key: string; keyCode: number; commands?: string[] }
> = {
  backspace: { code: 'Backspace', key: 'Backspace', keyCode: 8, commands: ['deleteBackward'] },
  delete: { code: 'Delete', key: 'Delete', keyCode: 46, commands: ['deleteForward'] },
  enter: { code: 'Enter', key: 'Enter', keyCode: 13, commands: ['insertNewline'] },
  return: { code: 'Enter', key: 'Enter', keyCode: 13, commands: ['insertNewline'] },
  tab: { code: 'Tab', key: 'Tab', keyCode: 9 },
  escape: { code: 'Escape', key: 'Escape', keyCode: 27 },
  arrowup: { code: 'ArrowUp', key: 'ArrowUp', keyCode: 38, commands: ['moveUp'] },
  arrowdown: { code: 'ArrowDown', key: 'ArrowDown', keyCode: 40, commands: ['moveDown'] },
  arrowleft: { code: 'ArrowLeft', key: 'ArrowLeft', keyCode: 37, commands: ['moveLeft'] },
  arrowright: { code: 'ArrowRight', key: 'ArrowRight', keyCode: 39, commands: ['moveRight'] },
  home: { code: 'Home', key: 'Home', keyCode: 36, commands: ['moveToBeginningOfDocument'] },
  end: { code: 'End', key: 'End', keyCode: 35, commands: ['moveToEndOfDocument'] },
  'meta+a': { code: 'KeyA', key: 'a', keyCode: 65, commands: ['selectAll'] },
  'ctrl+a': { code: 'KeyA', key: 'a', keyCode: 65, commands: ['selectAll'] },
  'meta+c': { code: 'KeyC', key: 'c', keyCode: 67, commands: ['copy'] },
  'meta+v': { code: 'KeyV', key: 'v', keyCode: 86, commands: ['paste'] }
}

export async function dispatchCdpKeyChord(
  send: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  chord: string
): Promise<void> {
  const normalized = chord.trim().toLowerCase()
  const parts = normalized.split('+').map((p) => p.trim())
  let modifiers = 0
  for (const part of parts.slice(0, -1)) {
    if (part === 'alt' || part === 'option') {
      modifiers |= 1
    }
    if (part === 'ctrl' || part === 'control') {
      modifiers |= 2
    }
    if (part === 'meta' || part === 'cmd' || part === 'command' || part === 'super') {
      modifiers |= 4
    }
    if (part === 'shift') {
      modifiers |= 8
    }
  }
  const mainKey = parts.at(-1) ?? ''
  const spec = MAC_KEY_COMMANDS[normalized] ?? MAC_KEY_COMMANDS[mainKey]
  if (spec) {
    await send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
      modifiers,
      ...(spec.commands ? { commands: spec.commands } : {})
    })
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
      modifiers
    })
    return
  }
  if (mainKey.length === 1 && modifiers === 0) {
    await send('Input.insertText', { text: mainKey })
    return
  }
  const upper = mainKey.toUpperCase()
  const keyCode = upper.charCodeAt(0)
  await send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: mainKey,
    code: /^[A-Z]$/.test(upper) ? `Key${upper}` : mainKey,
    windowsVirtualKeyCode: keyCode,
    modifiers
  })
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: mainKey,
    code: /^[A-Z]$/.test(upper) ? `Key${upper}` : mainKey,
    windowsVirtualKeyCode: keyCode,
    modifiers
  })
}
