import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RoleGuard } from '../auth/role.guard';
import { HomeService } from './home.service';

@ApiTags('Home')
@ApiCookieAuth('cookie')
@UseGuards(RoleGuard)
@Controller('home')
export class HomeController {
  constructor(private readonly service: HomeService) {}

  @ApiOperation({ summary: "Page d'accueil : tâches, créneau, nouveautés et chiffres selon mes droits" })
  @Get()
  get(@Req() req: { user: { id: number; email: string; roles: string[] } }) {
    return this.service.forUser(req.user);
  }
}
