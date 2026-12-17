import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const JWT_SECRET = process.env.JWT_SECRET || 'secreta_barbearia_key';

export const login = async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'E-mail e senha são obrigatórios' });
    }

    const emailNormalizado = String(email).trim().toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email: emailNormalizado },
      include: { shop: true },
    });

    if (!user) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }

    const senhaValida = user.passwordHash.startsWith('$2')
      ? await bcrypt.compare(String(password), user.passwordHash)
      : String(password) === user.passwordHash;

    if (!senhaValida) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }

    const token = jwt.sign(
      {
        userId: user.id,
        role: user.role,
        shopId: user.shopId,
        slug: user.shop?.slug,
      },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    return res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        shopId: user.shopId,
        shopSlug: user.shop?.slug,
        shopName: user.shop?.name,
        billingStatus: user.shop?.billingStatus,
      },
      token,
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Erro ao autenticar' });
  }
};