const cli = require.resolve('@nestjs/cli/bin/nest.js');
const canUseSystemCa = process.allowedNodeEnvironmentFlags.has('--use-system-ca');
const options = canUseSystemCa ? ['--exec', 'node --use-system-ca'] : [];

// Nest launches the application in a child Node process, so pass the flag to that process.
process.argv.splice(1, 1, cli, 'start', ...options);
require(cli);
