import { Module } from '@nestjs/common';
import { ClientGhgController, GhgController } from './ghg.controller';
import { GhgService } from './ghg.service';

@Module({ controllers: [GhgController, ClientGhgController], providers: [GhgService] })
export class GhgModule {}
