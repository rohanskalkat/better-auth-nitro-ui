export async function run(command: string[], cwd: string): Promise<void> {
  const process = Bun.spawn(command, {
    cwd: cwd,
    stdin: 'inherit',
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const status = await process.exited
  if (status !== 0) throw new Error(`${command.join(' ')} exited with status ${status}.`)
}
