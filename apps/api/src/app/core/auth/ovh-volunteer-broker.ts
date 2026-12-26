import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { request } from 'node:http';
import { durableDemoSignInTarget, isDurableSignupAddress } from './ovh-durable-auth';

const socketPath = '/run/alegria-volunteer/provision.sock';
export function managedVolunteerWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OVH_MANAGED_VOLUNTEER_PROVISION === 'v1' &&
    env.NEON_AUTH_OVH_TEST_SIGNUP === 'capture-domain-with-seed-v1' && !!durableDemoSignInTarget(env);
}

export async function provisionManagedVolunteer(input: {actorId:number;firstName:string;lastName:string;email:string;
  phone:string|null;password:string}): Promise<{volunteerId:number;userId:number}> {
  const {email,password} = input;
  if (!managedVolunteerWritesEnabled() || !isDurableSignupAddress(email) || !/^[A-Za-z0-9_-]{24,64}$/.test(password)) {
    throw new ServiceUnavailableException('Création Better Auth indisponible sur cette préprod.');
  }
  const body = JSON.stringify(input);
  return new Promise((resolve, reject) => {
    const fail = () => reject(new ServiceUnavailableException('Création Better Auth non confirmée. Vérifiez ce compte avant de réessayer.'));
    const req = request({socketPath, path:'/provision-volunteer',method:'POST', timeout: 28_000,
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}}, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => { size+=chunk.length; if (size>1024) {res.destroy(); fail();} else chunks.push(chunk); });
      res.on('error', fail);
      res.on('end', () => {
        if (res.statusCode===409) return reject(new ConflictException('Un compte Better Auth utilise déjà cette adresse.'));
        try {
          const out = JSON.parse(Buffer.concat(chunks).toString());
          if (res.statusCode!==201 || out.email!==email || out.emailVerified!==true || out.role!=='user' ||
            !Number.isSafeInteger(out.volunteerId) || out.volunteerId<1 || !Number.isSafeInteger(out.userId) || out.userId<1) return fail();
          resolve({volunteerId:out.volunteerId,userId:out.userId});
        } catch { fail(); }
      });
    });
    req.on('error', fail);
    req.on('timeout', () => {req.destroy(); fail();});
    req.end(body);
  });
}
