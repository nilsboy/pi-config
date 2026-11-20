// Pure resolvers for the done-sound extension.

// resolveDoneSoundCommand turns the environment (PI_DONE_PLAYER,
// PI_DONE_SOUND) plus a caller-supplied default sound into the command
// that plays the sound, or undefined when the feature is opted out
// (PI_DONE_SOUND=""). The default sound comes from the caller so this
// module stays free of runtime paths.

// resolveBellFlag decides whether the terminal bell accompanies the
// sound: the VM's audio only reaches the host while the graphical
// spice console is attached, so over plain SSH or tmux the audible
// path is the bell, forwarded through the terminal to the machine the
// user sits at. On by default whenever pi's stdout is a TTY;
// PI_DONE_BELL="" opts out. Non-TTY stdout (print/RPC protocol
// streams) never gets the bell byte.

export interface DoneSoundCommand {
	command: string;
	args: string[];
}

const DEFAULT_PLAYER = "pw-play";

export function resolveDoneSoundCommand(
	env: { PI_DONE_PLAYER?: string; PI_DONE_SOUND?: string },
	defaultSound: string,
): DoneSoundCommand | undefined {
	if (env.PI_DONE_SOUND === "") {
		return undefined;
	}
	const sound =
		env.PI_DONE_SOUND && env.PI_DONE_SOUND !== ""
			? env.PI_DONE_SOUND
			: defaultSound;
	const command =
		env.PI_DONE_PLAYER && env.PI_DONE_PLAYER !== ""
			? env.PI_DONE_PLAYER
			: DEFAULT_PLAYER;
	return { command, args: [sound] };
}

export function resolveBellFlag(
	env: { PI_DONE_BELL?: string },
	isTty: boolean,
): boolean {
	return isTty && env.PI_DONE_BELL !== "";
}
