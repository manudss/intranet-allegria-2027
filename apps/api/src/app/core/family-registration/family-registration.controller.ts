import { authorizationPdf } from './signature-pdf';
import { signatureAppearance } from './signature-code';
import { UploadedFile, Put } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { RegistrationDocumentsService } from './registration-documents.service';
import { UseInterceptors } from '@nestjs/common';
import { PrivateResponseInterceptor } from './private-response.interceptor';
import { RegistrationHealthService } from './registration-health.service';
import { HealthReviewService } from './health-review.service';
import { healthPdf } from './health-pdf';
import { registrationPdf } from './registration-pdf';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { clearMagicChallengesAt, validMailValue } from '../auth/neon-auth';
import { FamilyNeonAccess, clearFamilySession, familyMagicCallback, familyMagicConfigured, familyNeonConfig, familyPage } from './family-neon-auth';
import {
  AccessLevelRequired,
  AccessModule,
  AccessScope,
  AccessScopeInfo,
  GroupScopeAware,
} from '../auth/access-module.decorator';
import { AccessRightsService } from '../access-rights/access-rights.service';
import { RoleGuard } from '../auth/role.guard';
import { FamilyRegistrationService, emailValue, plainObject } from './family-registration.service';
import { RegistrationStaffService, cleanItems } from './registration-staff.service';
import type { Request, Response } from 'express';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
const token = (r: Request) =>
  String(r.headers.cookie || '')
    .split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith('alegria_family='))
    ?.slice(15) || '';
function revision(p: Record<string, unknown>) {
  if (!Number.isInteger(p.revision) || Number(p.revision) < 0)
    throw new BadRequestException('Révision requise');
  return Number(p.revision);
}
/** Family sessions are separate from staff bearer tokens. Every owner lookup is server-side. */
@Public()
@UseGuards(ThrottlerGuard)
// Explicit policy: the legacy public module also registers global throttler options (5/10min).
@Throttle({ default: { limit: 120, ttl: 60000 } })
@UseInterceptors(PrivateResponseInterceptor)
@Controller('public/family-space')
export class FamilyRegistrationController {
  constructor(
    private readonly service: FamilyRegistrationService,
    private readonly health: RegistrationHealthService,
    private readonly documents: RegistrationDocumentsService,
    private readonly familyNeon: FamilyNeonAccess,
  ) {}
  private checkOrigin(r: Request) {
    const origin = r.headers.origin;
    if (!origin) throw new ForbiddenException('Origine requise');
    try {
      const url = new URL(origin);
      if (
        url.host !== r.get('host') &&
        !String(process.env.CORS_ORIGIN || '')
          .split(',')
          .includes(origin)
      )
        throw new Error();
    } catch {
      throw new ForbiddenException('Origine refusée');
    }
  }
  private async owner(r: Request, write = false) {
    if (write) this.checkOrigin(r);
    return familyMagicConfigured() ? this.familyNeon.owner(r.headers.cookie) : this.service.session(token(r));
  }
  @Get('rules') rules() {
    return this.service.rules().then((rules) => ({ ...rules, familyMagicEnabled: familyMagicConfigured() }));
  }
  @Post('magic/request')
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 5, ttl: 600000 } })
  async requestMagic(@Req() r: Request, @Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    if (!familyMagicConfigured()) throw new NotFoundException();
    const { origin } = familyNeonConfig();
    if (r.headers.origin !== origin || r.get('host') !== new URL(origin).host) throw new ForbiddenException('Origine refusée');
    const cookies = await this.familyNeon.send(emailValue(plainObject(raw).email)).catch(() => []);
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
  }
  @Get('magic/callback')
  @Header('Cache-Control', 'private, no-store')
  @Header('Referrer-Policy', 'no-referrer')
  async magicCallback(@Req() r: Request, @Res() res: Response) {
    if (!familyMagicConfigured()) throw new NotFoundException();
    if (r.get('host') !== new URL(familyNeonConfig().origin).host) throw new ForbiddenException('Origine refusée');
    const verifier = r.query['neon_auth_session_verifier'];
    const cookie = !r.query['error'] && validMailValue(verifier)
      ? await this.familyNeon.complete(verifier, r.headers.cookie).catch(() => null) : null;
    res.setHeader('Set-Cookie', [...clearMagicChallengesAt(familyMagicCallback), ...(cookie ? [cookie] : [])]);
    res.redirect(303, cookie ? familyPage : `${familyPage}?connexion=lien-invalide`);
  }
  @Throttle({ default: { limit: 5, ttl: 600000 } })
  @Post('access')
  access(@Req() r: Request, @Body() raw: unknown) {
    if (familyMagicConfigured()) throw new NotFoundException();
    this.checkOrigin(r);
    return this.service.challenge(plainObject(raw).email);
  }
  @Throttle({ default: { limit: 20, ttl: 600000 } })
  @Post('verify')
  async verify(@Req() r: Request, @Body() raw: unknown, @Res({ passthrough: true }) res: Response) {
    if (familyMagicConfigured()) throw new NotFoundException();
    this.checkOrigin(r);
    const p = plainObject(raw),
      result = await this.service.verify(String(p.challengeId || ''), String(p.code || ''));
    res.cookie('alegria_family', result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/api/public/family-space',
    });
    res.setHeader('Cache-Control', 'no-store');
    return this.service.get(result.familyId);
  }
  @Throttle({ default: { limit: 10, ttl: 600000 } })
  @Post('preview-demo')
  async previewDemo(
    @Req() r: Request,
    @Body() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (familyMagicConfigured()) throw new NotFoundException();
    this.checkOrigin(r);
    if (Object.keys(plainObject(raw)).length)
      throw new BadRequestException('La famille fictive ne peut pas être changée');
    const result = await this.service.previewSession();
    res.cookie('alegria_family', result.token, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      maxAge: 4 * 60 * 60 * 1000,
      path: '/api/public/family-space',
    });
    res.setHeader('Cache-Control', 'no-store');
    return this.service.get(result.familyId);
  }
  @Get() async get(@Req() r: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.service.get(await this.owner(r));
  }
  @Delete('session') async logout(@Req() r: Request, @Res({ passthrough: true }) res: Response) {
    this.checkOrigin(r);
    if (familyMagicConfigured()) {
      if (r.headers.origin !== familyNeonConfig().origin) throw new ForbiddenException('Origine refusée');
      await this.familyNeon.logout(r.headers.cookie);
      res.setHeader('Set-Cookie', clearFamilySession);
    } else {
      await this.service.logout(token(r));
      res.clearCookie('alegria_family', { path: '/api/public/family-space' });
    }
    return { ok: true };
  }
  @Post('youths') async add(@Req() r: Request, @Body() raw: unknown) {
    return this.service.add(await this.owner(r, true), revision(plainObject(raw)));
  }
  @Patch('contact') async contact(@Req() r: Request, @Body() raw: unknown) {
    const p = plainObject(raw);
    return this.service.saveContact(await this.owner(r, true), revision(p), p.contact);
  }
  @Patch('youths/:id') async save(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
  ) {
    const p = plainObject(raw);
    return this.service.saveYouth(await this.owner(r, true), id, revision(p), p.patch);
  }
  @Post('youths/:id/signatures') async sign(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
  ) {
    const p = plainObject(raw);
    return this.service.sign(await this.owner(r, true), id, revision(p), p);
  }
  @Post('youths/:id/signatures/code') async signatureCode(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
  ) {
    const p = plainObject(raw);
    return this.service.requestSignatureCode(await this.owner(r, true), id, revision(p), p);
  }
  @Get('youths/:id/documents') async documentList(@Req() r: Request, @Param('id') id: string) {
    return this.documents.list(await this.owner(r), id);
  }
  @Post('youths/:id/documents')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  async documentUpload(
    @Req() r: Request,
    @Param('id') id: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string },
  ) {
    return this.documents.upload(await this.owner(r, true), id, file);
  }
  @Get('youths/:id/documents/:documentId') async documentDownload(
    @Req() r: Request,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
  ) {
    const d = await this.documents.download(await this.owner(r), id, documentId);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', d.mime);
    res.setHeader('Content-Disposition', 'attachment; filename="document"');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.send(d.content);
  }
  @Get('youths/:id/health/declaration') async healthDeclaration(
    @Req() r: Request,
    @Param('id') id: string,
  ) {
    this.service.youth(await this.service.get(await this.owner(r)), id);
    return await this.health.declaration();
  }
  @Get('youths/:id/health') async healthGet(@Req() r: Request, @Param('id') id: string) {
    return this.health.get(await this.owner(r), id);
  }
  @Patch('youths/:id/health') async healthSave(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
  ) {
    const p = plainObject(raw);
    return this.health.save(await this.owner(r, true), id, revision(p), p.health);
  }
  @Post('youths/:id/health/sign') async healthSign(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
  ) {
    const p = plainObject(raw);
    return this.health.sign(await this.owner(r, true), id, revision(p), p);
  }
  @Post('youths/:id/health/sign/code') async healthSignatureCode(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
  ) {
    const p = plainObject(raw);
    return this.health.requestCode(await this.owner(r, true), id, revision(p), p);
  }
  @Post('youths/:id/health/preview') async healthPreview(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
    @Res() res: Response,
  ) {
    const p = plainObject(raw),
      familyId = await this.owner(r, true);
    const bytes = await this.health.preview(familyId, id, p.health, p.signature);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.send(Buffer.from(bytes));
  }
  @Post('youths/:id/templates/:templateId/preview') async authorizationPreview(
    @Req() r: Request,
    @Param('id') id: string,
    @Param('templateId') templateId: string,
    @Body() raw: unknown,
    @Res() res: Response,
  ) {
    const family = await this.service.get(await this.owner(r, true)),
      youth = this.service.youth(family, id),
      p = plainObject(raw);
    const template = (await this.service.rules()).templates.find(
      (t) => t.id === templateId && t.enabled,
    );
    if (!template) throw new BadRequestException('Modèle indisponible');
    const planned = p.appearance
      ? {
          name: String(p.name || '').slice(0, 180),
          appearance: await signatureAppearance(p.appearance),
        }
      : undefined;
    const bytes = await authorizationPdf(
      JSON.stringify({ template, identity: youth.identity }),
      undefined,
      planned,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.send(Buffer.from(bytes));
  }
  @Get('youths/:id/health/pdf') async healthPdf(
    @Req() r: Request,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const bytes = await this.health.pdf(await this.owner(r), id);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="fiche-sanitaire.pdf"');
    res.send(Buffer.from(bytes));
  }
  @Get('youths/:id/templates/:templateId/pdf')
  async unsignedPdf(
    @Req() r: Request,
    @Param('id') id: string,
    @Param('templateId') templateId: string,
    @Res() res: Response,
  ) {
    const family = await this.service.get(await this.owner(r));
    const youth = this.service.youth(family, id);
    const template = (await this.service.rules()).templates.find(
      (t) => t.id === templateId && t.enabled,
    );
    if (!template) throw new BadRequestException('Modèle indisponible');
    const bytes = await registrationPdf([
      template.title,
      'Version ' + template.version,
      'Jeune : ' + youth.identity.firstName + ' ' + youth.identity.lastName,
      ...template.text.split('\n'),
      'DOCUMENT SANS ATTESTATION',
      'Ce téléchargement ne signe pas le document. Une signature externe doit être vérifiée séparément.',
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="document-a-signer.pdf"');
    res.send(Buffer.from(bytes));
  }
  @Get('youths/:id/signatures/:index/pdf')
  async signedPdf(
    @Req() r: Request,
    @Param('id') id: string,
    @Param('index') index: string,
    @Res() res: Response,
  ) {
    const family = await this.service.get(await this.owner(r));
    const youth = this.service.youth(family, id);
    const signature = youth.signatures[Number(index)];
    if (!signature?.snapshot) throw new BadRequestException('Document indisponible');
    const bytes = await authorizationPdf(signature.snapshot, signature);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="autorisation.pdf"');
    res.send(Buffer.from(bytes));
  }
  @Get('youths/:id/transport') async transport(
    @Req() r: Request,
    @Res({ passthrough: true }) res: Response,
    @Param('id') id: string,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.service.transportForYouth(await this.owner(r), id);
  }
  @Post('youths/:id/submit') async submit(
    @Req() r: Request,
    @Param('id') id: string,
    @Body() raw: unknown,
  ) {
    const p = plainObject(raw);
    return this.service.submit(await this.owner(r, true), id, revision(p), p.accepted);
  }
}
@UseInterceptors(PrivateResponseInterceptor)
@Controller('family-registrations')
@UseGuards(RoleGuard)
@AccessModule('PARTICIPANTS')
// Validation des dossiers, pièces justificatives : niveau Gérer (parité avec ADMIN et COORDINATOR).
@AccessLevelRequired('MANAGE')
@GroupScopeAware()
export class FamilyRegistrationStaffController {
  constructor(
    private readonly service: FamilyRegistrationService,
    private readonly documents: RegistrationDocumentsService,
    private readonly accessRights: AccessRightsService,
    private readonly staff: RegistrationStaffService,
  ) {}
  /** Un dossier jeune sans participant rattaché n'appartient à aucun groupe : hors portée limitée. */
  private async assertYouth(scope: AccessScopeInfo, family: string, youth: string) {
    if (scope.all) return;
    const y = this.service.youth(await this.service.get(family), youth);
    const ok = await this.accessRights.participantIdsInScope(scope, [y.participantId]);
    if (!ok.size) throw new NotFoundException('Dossier introuvable');
  }
  private async scoped(scope: AccessScopeInfo) {
    const families = await this.service.list();
    if (scope.all) return families;
    const ok = await this.accessRights.participantIdsInScope(
      scope,
      families.flatMap((f: { youths: { participantId?: number }[] }) =>
        f.youths.map((y) => y.participantId),
      ),
    );
    return families
      .map((f: { youths: { participantId?: number }[] }) => ({
        ...f,
        youths: f.youths.filter((y) => y.participantId != null && ok.has(y.participantId)),
      }))
      .filter((f: { youths: unknown[] }) => f.youths.length > 0);
  }
  @Get() async list(@AccessScope() scope: AccessScopeInfo) {
    return this.scoped(scope);
  }
  /** Liste paginée, filtrée et triée côté serveur, avec compteurs par statut. */
  @Get('page') async page(
    @Query() query: Record<string, string>,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    return this.staff.page(await this.scoped(scope), query, r.user.email);
  }
  @Get('export') async exportCsv(
    @Query() query: Record<string, string>,
    @Req() r: Request & { user: { email: string } },
    @Res() res: Response,
    @AccessScope() scope: AccessScopeInfo,
  ) {
    const csv = await this.staff.exportCsv(await this.scoped(scope), query, r.user.email);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="inscriptions-familles.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  }
  @Post('bulk-review') async bulkReview(
    @Body() raw: unknown,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    const p = plainObject(raw);
    const items = cleanItems(p.items);
    for (const it of items) await this.assertYouth(scope, String(it?.family), String(it?.youth));
    return this.staff.bulkReview(items, p.state, p.reason, r.user.email);
  }
  @Get(':family/youths/:youth') async detail(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.staff.detail(family, youth);
  }
  /** Historique complet d'un dossier : qui a fait quoi, quand, statut avant et après, motif. */
  @Get(':family/youths/:youth/history') async history(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.staff.history(family, youth, 200, scope.all);
  }
  @Post(':family/youths/:youth/note') async note(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Body() raw: unknown,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.staff.note(family, youth, plainObject(raw).text, r.user.email, scope.all);
  }
  @Get('staff-members') staffMembers() {
    return this.staff.staffMembers();
  }
  @Post(':family/youths/:youth/assign') async assign(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Body() raw: unknown,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.staff.assign(family, youth, plainObject(raw).assignee, r.user.email);
  }
  @Post('assign') async assignMany(
    @Body() raw: unknown,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    const p = plainObject(raw);
    const items = cleanItems(p.items);
    for (const it of items) await this.assertYouth(scope, String(it?.family), String(it?.youth));
    return this.staff.assignMany(items, p.assignee, r.user.email);
  }
  @Post(':family/youths/:youth/presence') async presence(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.staff.touch(family, youth, r.user.email);
  }
  @Get(':family/youths/:youth/documents') async documentsList(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.documents.list(family, youth);
  }
  @Patch(':family/youths/:youth/documents/:document') async reviewDocument(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Param('document') document: string,
    @Body() raw: unknown,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    const p = plainObject(raw);
    return this.documents.staffReview(family, youth, document, p.status, p.reason, r.user.email);
  }
  @Get(':family/youths/:youth/documents/:document') async downloadDocument(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Param('document') document: string,
    @Req() r: Request & { user: { email: string } },
    @Res() res: Response,
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    const d = await this.documents.staffDownload(family, youth, document, r.user.email);
    res.setHeader('Content-Type', d.mime);
    res.setHeader('Content-Disposition', 'attachment; filename="piece-administrative"');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.send(d.content);
  }

  @Get('rules') rules() {
    return this.service.rules();
  }
  @Patch('rules') @AccessModule('ADMIN') configure(@Body() p: unknown) {
    return this.service.configure(p);
  }
  @Post(':id/youths/:youthId/review') async review(
    @Param('id') id: string,
    @Param('youthId') youthId: string,
    @Body() raw: unknown,
    @Req() req: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, id, youthId);
    const p = plainObject(raw);
    return this.service.review(id, youthId, revision(p), p.state, p.reason, req.user.email);
  }
}

@Controller('catering-needs')
@UseGuards(RoleGuard)
@AccessModule('CATERING')
export class CateringNeedsController {
  constructor(private readonly health: RegistrationHealthService) {}
  @Get() async list(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.health.catering();
  }
  /** 'demo' | 'approved' | 'closed' : lets the page show the fictional-data banner. */
  @Get('mode') async mode() {
    return { mode: await this.health.mode() };
  }
}

@UseInterceptors(PrivateResponseInterceptor)
@UseGuards(RoleGuard)
@AccessModule('HEALTH')
@GroupScopeAware()
@Controller('family-health')
export class FamilyHealthStaffController {
  constructor(
    private readonly health: RegistrationHealthService,
    private readonly families: FamilyRegistrationService,
    private readonly accessRights: AccessRightsService,
    private readonly review: HealthReviewService,
  ) {}
  private async scopedRows(scope: AccessScopeInfo) {
    const rows = await this.health.staffList();
    if (scope.all) return rows;
    const ok = await this.accessRights.participantIdsInScope(
      scope,
      rows.map((r: { participantId?: number }) => r.participantId),
    );
    return rows.filter((r: { participantId?: number }) => r.participantId != null && ok.has(r.participantId));
  }
  /** Tableau de bord santé : liste enrichie (statut, signaux, groupes). Aucun détail médical. */
  @Get('board') async board(@Req() r: Request & { user: { email: string } }, @AccessScope() scope: AccessScopeInfo) {
    return this.review.enrich(await this.scopedRows(scope), r.user.email);
  }
  @Get('groups') groups() {
    return this.review.groups();
  }
  @AccessLevelRequired('EDIT')
  @Post('groups') createGroup(@Body() b: { name?: unknown }, @Req() r: Request & { user: { email: string } }) {
    return this.review.createGroup(b?.name, r.user.email);
  }
  @AccessLevelRequired('EDIT')
  @Delete('groups/:id') deleteGroup(@Param('id') id: string) {
    return this.review.deleteGroup(Number(id));
  }
  @AccessLevelRequired('EDIT')
  @Post('bulk-validate') async bulkValidate(
    @Body() b: { items?: { family: string; youth: string }[] },
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    const allowed: { family: string; youth: string }[] = [];
    for (const it of Array.isArray(b?.items) ? b.items : []) {
      try {
        await this.assertYouth(scope, it.family, it.youth);
        allowed.push(it);
      } catch {
        /* hors périmètre : ignoré */
      }
    }
    return this.review.bulkValidate(allowed, r.user.email);
  }
  @AccessLevelRequired('EDIT')
  @Post(':family/youths/:youth/status') async status(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Body() b: { status?: unknown; reason?: unknown },
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.review.setStatus(family, youth, b?.status, b?.reason, r.user.email);
  }
  @Get(':family/youths/:youth/notes') async notes(@Param('family') family: string, @Param('youth') youth: string, @AccessScope() scope: AccessScopeInfo) {
    await this.assertYouth(scope, family, youth);
    return this.review.notes(family, youth);
  }
  @AccessLevelRequired('EDIT')
  @Post(':family/youths/:youth/notes') async addNote(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Body() b: { body?: unknown },
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.review.addNote(family, youth, b?.body, r.user.email);
  }
  @Get(':family/youths/:youth/journal') async journal(@Param('family') family: string, @Param('youth') youth: string, @AccessScope() scope: AccessScopeInfo) {
    await this.assertYouth(scope, family, youth);
    return this.review.journal(family, youth);
  }
  @AccessLevelRequired('EDIT')
  @Put(':family/youths/:youth/groups') async setGroups(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Body() b: { groupIds?: unknown },
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.review.setGroups(family, youth, b?.groupIds, r.user.email);
  }
  @AccessLevelRequired('EDIT')
  @Put(':family/youths/:youth/assignee') async assign(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Body() b: { assignee?: unknown },
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.review.assign(family, youth, b?.assignee ?? null, r.user.email);
  }
  @Get(':family/youths/:youth/requests') async requests(@Param('family') family: string, @Param('youth') youth: string, @AccessScope() scope: AccessScopeInfo) {
    await this.assertYouth(scope, family, youth);
    return this.review.requests(family, youth);
  }
  @AccessLevelRequired('EDIT')
  @Post(':family/youths/:youth/requests') async requestInfo(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Body() b: { question?: unknown; kind?: unknown },
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.review.requestInfo(family, youth, b?.question, b?.kind, r.user.email);
  }
  private async assertYouth(scope: AccessScopeInfo, family: string, youth: string) {
    if (scope.all) return;
    const y = this.families.youth(await this.families.get(family), youth);
    const ok = await this.accessRights.participantIdsInScope(scope, [y.participantId]);
    if (!ok.size) throw new NotFoundException('Dossier introuvable');
  }
  @Get('mode') async mode() {
    return { mode: await this.health.mode() };
  }
  @Get() async list(@AccessScope() scope: AccessScopeInfo) {
    const rows = await this.health.staffList();
    if (scope.all) return rows;
    const ok = await this.accessRights.participantIdsInScope(
      scope,
      rows.map((r: { participantId?: number }) => r.participantId),
    );
    return rows.filter(
      (r: { participantId?: number }) => r.participantId != null && ok.has(r.participantId),
    );
  }
  @Get(':family/youths/:youth') async read(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Req() r: Request & { user: { email: string } },
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    return this.health.staffRead(family, youth, r.user.email);
  }
  @Get(':family/youths/:youth/pdf') async pdf(
    @Param('family') family: string,
    @Param('youth') youth: string,
    @Req() r: Request & { user: { email: string } },
    @Res() res: Response,
    @AccessScope() scope: AccessScopeInfo,
  ) {
    await this.assertYouth(scope, family, youth);
    const data = await this.health.staffRead(family, youth, r.user.email);
    const f = await this.families.get(family);
    const bytes = await healthPdf(
      { ...f, contact: data.contact },
      this.families.youth(f, youth),
      data.health,
      (await this.health.declaration()).text || '',
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="fiche-sanitaire.pdf"');
    res.send(Buffer.from(bytes));
  }
}
