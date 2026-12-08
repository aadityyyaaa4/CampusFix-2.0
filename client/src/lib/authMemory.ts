// Hold any fallback Bearer session token strictly in JS memory (never localStorage or sessionStorage).
let memoryBearerToken: string | null = null;

export function getAuthToken(): string | null {
  return memoryBearerToken;
}

export function setAuthToken(token: string | null): void {
  memoryBearerToken = token;
}
