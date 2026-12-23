import {
  Body,
  Controller,
  Delete,
  GoneException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CommissionService } from './commission.service';
import { CreateCityCommissionDto } from './dto/create-city-commission.dto';
import { UpdateCityCommissionDto } from './dto/update-city-commission.dto';
import { UpdateDefaultCommissionDto } from './dto/update-default-commission.dto';

@ApiTags('Commissions')
@Controller('commissions')
export class CommissionController {
  constructor(private readonly commissionService: CommissionService) {}

  private legacyWritesDisabled(): never {
    throw new GoneException(
      'Legacy commission writes are retired. Use POST /financial-policies to publish a canonical policy revision.',
    );
  }

  @Post()
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Create city commission (Admin only)' })
  async create(@Body() dto: CreateCityCommissionDto) {
    return this.legacyWritesDisabled();
  }

  @Get()
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Get all city commissions with pagination (Admin only)' })
  async findAll(@Query() pagination: PaginationDto) {
    const [items, total] = await this.commissionService.findAll(pagination);
    return {
      message: 'City commissions fetched successfully',
      data: {
        items,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  @Get('default')
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Get the nationwide default commission (Admin only)' })
  async getDefault() {
    const data = await this.commissionService.getDefaultCommission();
    return { message: 'Default commission fetched successfully', data };
  }

  @Get('global')
  @Public()
  @ApiOperation({ summary: 'Get the current global commission estimate' })
  async getGlobalEstimate() {
    const { commissionPercentage } = await this.commissionService.getDefaultCommission();
    return { message: 'Commission fetched successfully', data: { commissionPercentage } };
  }

  @Get('cities')
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'List all Indian cities with their effective commission (Admin only)' })
  async findAllCities(
    @Query() pagination: PaginationDto,
    @Query('state') state?: string,
  ) {
    const [items, total] = await this.commissionService.findAllIndianCities(
      pagination,
      state,
    );
    return {
      message: 'City commissions fetched successfully',
      data: {
        items,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / (pagination.limit || 10)),
      },
    };
  }

  @Patch('default')
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update the nationwide default commission (Admin only)' })
  async updateDefault(@Body() dto: UpdateDefaultCommissionDto) {
    return this.legacyWritesDisabled();
  }

  // NOTE: this route must come before /:id to avoid route collision
  @Get('city/:city')
  @Public()
  @ApiOperation({ summary: 'Get the canonical commission percentage by city name (Public)' })
  @ApiParam({ name: 'city', example: 'Mumbai', description: 'City name' })
  async getByCity(@Param('city') city: string, @Query('state') state?: string) {
    const data = await this.commissionService.getCommissionByCity(city, state);
    return { message: 'Commission fetched successfully', data };
  }

  @Get(':id')
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Get city commission by ID (Admin only)' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const data = await this.commissionService.findOne(id);
    return { message: 'City commission fetched successfully', data };
  }

  @Patch(':id')
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Update city commission (Admin only)' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCityCommissionDto) {
    return this.legacyWritesDisabled();
  }

  @Delete(':id')
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete city commission (Admin only)' })
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.legacyWritesDisabled();
  }
}
