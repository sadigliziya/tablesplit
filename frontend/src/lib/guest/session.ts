/** The guest session token for a table lives only in this browser (no account, no cookie). */
const key = (code: string) => `ts.guest.${code}`;

export function loadToken(code: string): string | null {
	try {
		return localStorage.getItem(key(code));
	} catch {
		return null;
	}
}

export function saveToken(code: string, token: string) {
	try {
		localStorage.setItem(key(code), token);
	} catch {
		/* private mode: the session lasts as long as the tab */
	}
}

export function clearToken(code: string) {
	try {
		localStorage.removeItem(key(code));
	} catch {
		/* ignore */
	}
}
