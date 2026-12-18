// controllers/refresh.controller.ts
import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../../../config/db';
import { keys } from '../../../config/keys';


interface RefreshPayload {
  id: string;
  type?: string;
}

export const refreshToken = async (req: Request, res: Response) => {
  const token = req.cookies?.refreshToken;

  if (!token) {
    return res.status(401).json({ accessToken: null });
  }

  try {
    const payload = jwt.verify(token, keys.publicKey, {
      algorithms: ['RS256'],
    }) as RefreshPayload;

    if (payload.type !== 'refresh') {
      return res.status(401).json({ accessToken: null });
    }

    // Verifica que el admin siga existiendo (opcional pero recomendado)
    const result = await db.query(
      'SELECT id, email, rol FROM admins WHERE id = $1',
      [payload.id]
    );
    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ accessToken: null });
    }

    const newAccessToken = jwt.sign(
      { id: user.id, email: user.email, ...(user.rol ? { rol: user.rol } : {}) },
      keys.privateKey,
      { algorithm: 'RS256', expiresIn: '30min'  }
    );

    return res.json({ accessToken: newAccessToken });
  } catch {
    return res.sendStatus(403);
  }
};