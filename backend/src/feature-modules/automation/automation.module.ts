import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditEvent } from './audit/audit-event.entity';
import { AuditService } from './audit/audit.service';
import { JobRecord } from './jobs/job-record.entity';
import { JobRecordService } from './jobs/job-record.service';
import { OutboundMessage } from './outbound/outbound-message.entity';
import { OutboundMessageService } from './outbound/outbound-message.service';

/** Needs a MESSAGE_SENDER provider (bound by the messaging module) in scope; see wiring notes. */
@Module({
  imports: [TypeOrmModule.forFeature([AuditEvent, JobRecord, OutboundMessage])],
  providers: [AuditService, JobRecordService, OutboundMessageService],
  exports: [AuditService, JobRecordService, OutboundMessageService],
})
export class AutomationModule {}
