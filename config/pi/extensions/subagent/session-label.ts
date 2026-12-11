// Pi session IDs are UUIDv7: the leading characters encode the creation time, so
// sessions started within the same few hours share a prefix. Use the random tail
// so each Pi session gets its own Rex subagent session.
export function shortPiSessionId(piSessionId: string): string {
	return piSessionId.replaceAll("-", "").slice(-8);
}
