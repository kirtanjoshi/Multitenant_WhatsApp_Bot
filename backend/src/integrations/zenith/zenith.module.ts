import { Module } from '@nestjs/common';
import { ZenithClient } from './zenith.client';

@Module({ providers: [ZenithClient], exports: [ZenithClient] })
export class ZenithModule {}
