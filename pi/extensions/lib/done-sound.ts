// Pure resolver for the done-sound extension: turns the environment
// (PI_DONE_PLAYER, PI_DONE_SOUND) into the command that plays the
// sound, or undefined when the feature is opted out (PI_DONE_SOUND="").

export interface DoneSoundCommand {
	command: string;
	args: string[];
}

const DEFAULT_PLAYER = "pw-play";
const DEFAULT_SOUND = "/usr/share/sounds/freedesktop/stereo/complete.oga";

export function resolveDoneSoundCommand(
	env: { PI_DONE_PLAYER?: string; PI_DONE_SOUND?: string },
): DoneSoundCommand | undefined {
	if (env.PI_DONE_SOUND === "") {
		return undefined;
	}
	const sound =
		env.PI_DONE_SOUND && env.PI_DONE_SOUND !== ""
			? env.PI_DONE_SOUND
			: DEFAULT_SOUND;
	const command =
		env.PI_DONE_PLAYER && env.PI_DONE_PLAYER !== ""
			? env.PI_DONE_PLAYER
			: DEFAULT_PLAYER;
	return { command, args: [sound] };
}
