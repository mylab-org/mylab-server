import { Test, TestingModule } from '@nestjs/testing';
import { LabService } from './lab.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationService } from '../notification/notification.service.js';

describe('LabService', () => {
  let service: LabService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LabService,
        { provide: PrismaService, useValue: {} },
        { provide: NotificationService, useValue: {} },
      ],
    }).compile();

    service = module.get<LabService>(LabService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
