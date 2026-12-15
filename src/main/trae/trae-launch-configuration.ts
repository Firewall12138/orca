/** Reuse the same profile and config for metadata and app-server without ACP-only flags. */
export function traeConfigurationArgs(launch: {
  args: readonly string[]
  prefixArgs: readonly string[]
}): string[] {
  const result: string[] = [...launch.prefixArgs]
  const args = launch.args.slice(launch.prefixArgs.length)
  const flags = ['-c', '--config', '-p', '--profile', '--enable', '--disable']
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (flags.includes(arg) && args[index + 1] !== undefined) {
      result.push(arg, args[++index])
    } else if (
      flags.some((flag) => arg.startsWith(`${flag}=`)) ||
      (arg.startsWith('-c') && arg.length > 2 && !arg.startsWith('--'))
    ) {
      result.push(arg)
    }
  }
  return result
}
