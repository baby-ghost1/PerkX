import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/auth.decorators';
import { PrismaService } from '../../common/prisma/prisma.module';

@ApiTags('Marketplace')
@Controller()
export class CatalogController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('brands')
  async brands() {
    const brands = await this.prisma.brand.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true, logoUrl: true, description: true },
    });
    return { data: brands };
  }

  @Public()
  @Get('categories')
  async categories() {
    const categories = await this.prisma.category.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true, description: true },
    });
    return { data: categories };
  }
}
