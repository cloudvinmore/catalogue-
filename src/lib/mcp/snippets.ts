// How each assistant is told about /api/mcp. Client-safe and pure; the key is put in only while it is on the owner's screen.

export const MCP_SERVER_NAME = 'indfurn-catalogue';
export const KEY_PLACEHOLDER = 'YOUR_ACCESS_KEY';

export type SetupGuide = {
  id: 'claude' | 'claude-code' | 'claude-desktop' | 'antigravity' | 'gemini';
  label: string;
  steps: string[];
  /** Values to copy one by one (a form on another site), or one block to paste into a file or a terminal. */
  copy: { label: string; text: string; block?: boolean }[];
};

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

export function setupGuides(origin: string, key: string | null): SetupGuide[] {
  const url = `${origin.replace(/\/+$/, '')}/api/mcp`;
  const token = key ?? KEY_PLACEHOLDER;
  const bearer = `Bearer ${token}`;
  return [
    {
      id: 'claude',
      label: 'Claude',
      steps: [
        'In Claude, open Settings, then Connectors. Choose Add, then Add custom connector. A free account can have one.',
        'Paste the server address and continue.',
        'For the sign-in method choose API key, paste the access key and send it as Authorization: Bearer. Then choose Add.',
      ],
      copy: [
        { label: 'Copy server address', text: url },
        ...(key ? [{ label: 'Copy access key', text: key }] : []),
      ],
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      steps: ['Run this once in a terminal.'],
      copy: [{ label: 'Copy command', text: `claude mcp add --transport http --scope user ${MCP_SERVER_NAME} ${url} --header "Authorization: ${bearer}"`, block: true }],
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      steps: ['Use this only if the connector form is not available. Node.js must be installed.', 'In Claude Desktop open Settings, Developer, Edit Config. Add this, save the file and restart Claude.'],
      copy: [
        {
          label: 'Copy settings',
          block: true,
          text: pretty({
            mcpServers: {
              [MCP_SERVER_NAME]: {
                command: 'npx',
                // No space after "Authorization:": Claude Desktop on Windows splits an argument at a space.
                args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH_HEADER}', '--transport', 'http-only', '--no-oauth'],
                env: { AUTH_HEADER: bearer },
              },
            },
          }),
        },
      ],
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      steps: ['In Antigravity open the agent menu, MCP Servers, Manage MCP Servers, View raw config. Add this and refresh the list.'],
      copy: [{ label: 'Copy settings', block: true, text: pretty({ mcpServers: { [MCP_SERVER_NAME]: { serverUrl: url, headers: { Authorization: bearer } } } }) }],
    },
    {
      id: 'gemini',
      label: 'Gemini CLI',
      steps: ['Add this to the settings.json file in the .gemini folder of your user account, then restart Gemini CLI.'],
      copy: [{ label: 'Copy settings', block: true, text: pretty({ mcpServers: { [MCP_SERVER_NAME]: { httpUrl: url, headers: { Authorization: bearer } } } }) }],
    },
  ];
}
