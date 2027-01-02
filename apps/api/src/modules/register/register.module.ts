import { Module } from '@nestjs/common';
import { Authenticators } from '../../auth/authenticators';
import { PublicRegisterController } from './public-register.controller';
import { RegisterController } from './register.controller';
import { RegisterService } from './register.service';
import { VesselsController } from './vessels.controller';

@Module({ controllers: [VesselsController, RegisterController, PublicRegisterController], providers: [RegisterService, Authenticators] })
export class RegisterModule {}
