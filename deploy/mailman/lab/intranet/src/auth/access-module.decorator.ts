import { createParamDecorator, SetMetadata } from '@nestjs/common';
export const AccessModule=(name:string)=>SetMetadata('lab-access-module',name);
export const AccessLevelRequired=(level:string)=>SetMetadata('lab-access-level',level);
export const OwnTeamIds=createParamDecorator(()=>null);
export const OwnVolunteerIds=createParamDecorator(()=>null);
export const VolunteerScopeAware=()=>SetMetadata('lab-scoped',true);
