export interface AuthUserPayload {
  id: number;
  username: string;
  email: string;
  department?: string;
  roles: string[];
  jti?: string;
  iat?: number;
  iatMs?: number;
  exp?: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserPayload;
      rawToken?: string;
    }
  }
}
