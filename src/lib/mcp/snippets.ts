// How each assistant is connected to /api/mcp. Client-safe and pure; a key is put in only while it is on its owner's screen.

export const MCP_SERVER_NAME = 'indfurn-catalogue';
export const KEY_PLACEHOLDER = 'YOUR_ACCESS_KEY';

type Copy = { label: string; text: string; /** One block to paste into a file or a terminal. */ block?: boolean };
export type SetupGuide = { id: 'claude' | 'chatgpt' | 'gemini'; label: string; intro?: string; steps: string[]; copy: Copy[]; note?: string };
export type AdvancedSetup = { id: 'claude-code' | 'claude-desktop' | 'antigravity' | 'gemini-cli'; label: string; steps: string; copy: Copy };

const address = (origin: string) => `${origin.replace(/\/+$/, '')}/api/mcp`;
const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/** The three tabs, for people who have never set up a connector. */
export function setupGuides(origin: string, key: string | null): SetupGuide[] {
  const url = address(origin);
  const values: Copy[] = [{ label: 'Copy server address', text: url }, ...(key ? [{ label: 'Copy access key', text: key }] : [])];
  return [
    {
      id: 'claude',
      label: 'Claude',
      steps: [
        'In Claude, open Settings, then Connectors. Choose Add custom connector.',
        'Name it INDFURN and paste the server address.',
        'For the sign-in method choose API key, paste your access key and send it as Authorization: Bearer. Then choose Add.',
        'Open the new INDFURN connector and set its read-only tools to Always allow, so Claude does not stop to ask each time.',
      ],
      copy: values,
      note: 'If Claude shows no API key choice, pick No sign-in and add a request header named Authorization with the value Bearer, a space, then your key. Use your own Claude account: in a shared Team workspace, everyone would use your key.',
    },
    {
      id: 'chatgpt',
      label: 'ChatGPT',
      intro: 'ChatGPT needs no access key. You sign in to INDFURN and tap Allow.',
      steps: [
        'On a device where you are signed in to INDFURN, open chatgpt.com/plugins in the same browser.',
        'Choose the plus button, then Add custom MCP server.',
        'Name it INDFURN and paste the server address. For authentication choose OAuth, accept the notice and choose Create as a plugin.',
        'Install the INDFURN plugin. When the INDFURN page opens, tap Allow.',
        'Start a new chat, type @ and pick INDFURN.',
      ],
      copy: values.slice(0, 1),
      note: 'ChatGPT may ask before it uses a tool. You can let it remember your answer for that chat. A work account may need its administrator to allow custom plugins.',
    },
    {
      id: 'gemini',
      label: 'Gemini & others',
      intro: 'The Gemini app cannot connect to INDFURN yet, and Gemini Enterprise needs a kind of sign-in that INDFURN does not offer. Use Claude or ChatGPT for now.',
      steps: ['Any other assistant can connect if it accepts a server address and an access key sent as Authorization: Bearer.'],
      copy: values,
    },
  ];
}

/** For someone technical: behind "Advanced / desktop setup". */
export function advancedSetups(origin: string, key: string | null): AdvancedSetup[] {
  const url = address(origin);
  const bearer = `Bearer ${key ?? KEY_PLACEHOLDER}`;
  return [
    {
      id: 'claude-code',
      label: 'Claude Code',
      steps: 'Run this once in a terminal.',
      copy: { label: 'Copy command', text: `claude mcp add --transport http --scope user ${MCP_SERVER_NAME} ${url} --header "Authorization: ${bearer}"`, block: true },
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      steps: 'Only if the connector form is not available. Node.js must be installed. In Claude Desktop open Settings, Developer, Edit Config, add this, save and restart.',
      copy: {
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
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      steps: 'Open the agent menu, MCP Servers, Manage MCP Servers, View raw config. Add this and refresh the list.',
      copy: { label: 'Copy settings', block: true, text: pretty({ mcpServers: { [MCP_SERVER_NAME]: { serverUrl: url, headers: { Authorization: bearer } } } }) },
    },
    {
      id: 'gemini-cli',
      label: 'Gemini CLI',
      steps: 'Add this to the settings.json file in the .gemini folder of your user account, then restart Gemini CLI.',
      copy: { label: 'Copy settings', block: true, text: pretty({ mcpServers: { [MCP_SERVER_NAME]: { httpUrl: url, headers: { Authorization: bearer } } } }) },
    },
  ];
}
