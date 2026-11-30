import { Controller, Get, Module, ParseIntPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { calendarFor, type CalendarEvent } from './calendar.js';

@ApiTags('calendar')
@Controller('calendar')
export class CalendarController {
  @Get()
  @ApiOperation({ summary: 'Tax calendar for the crypto part of PIT-38 (dates in Europe/Warsaw, verified flag per date)' })
  list(@Query('year', ParseIntPipe) year: number): CalendarEvent[] {
    return calendarFor(year);
  }
}

@Module({ controllers: [CalendarController] })
export class CalendarModule {}
