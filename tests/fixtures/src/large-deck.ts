/**
 * SYNTHETIC 30-slide lecture used to measure how many model requests the
 * ingestion pipeline makes. Invented terms with original one-sentence
 * definitions; not real course material.
 */
import { buildPptx, type PptxSlide } from './document-builders';

const TERMS: Array<[string, string]> = [
  ['Gross domestic product', 'the total market value of final goods and services produced in an economy in a year'],
  ['Nominal GDP', 'gross domestic product measured at current prices'],
  ['Real GDP', 'gross domestic product adjusted for changes in the price level'],
  ['GDP deflator', 'a price index that converts nominal GDP into real GDP'],
  ['Consumer price index', 'a measure of the average price of a fixed basket of consumer goods'],
  ['Unemployment rate', 'the share of the labour force that is jobless and actively seeking work'],
  ['Labour force', 'the number of people who are employed or actively looking for work'],
  ['Frictional unemployment', 'short-term joblessness while workers move between jobs'],
  ['Structural unemployment', 'joblessness caused by a mismatch between worker skills and available jobs'],
  ['Cyclical unemployment', 'joblessness caused by a downturn in the business cycle'],
  ['Business cycle', 'the recurring pattern of expansion and contraction in economic activity'],
  ['Recession', 'a significant decline in economic activity lasting more than a few months'],
  ['Fiscal policy', 'the use of government spending and taxation to influence the economy'],
  ['Budget deficit', 'a situation in which government spending exceeds tax revenue in a year'],
  ['Public debt', 'the total amount a government owes from past deficits'],
  ['Multiplier effect', 'the amplified change in output caused by an initial change in spending'],
  ['Marginal propensity to consume', 'the fraction of an extra dollar of income that is spent'],
  ['Automatic stabilizer', 'a government program that dampens swings in output without new legislation'],
  ['Money supply', 'the total amount of money circulating in an economy'],
  ['Central bank', 'the institution that manages a country’s money supply and interest rates'],
  ['Policy interest rate', 'the rate set by a central bank to guide short-term borrowing costs'],
  ['Open market operation', 'the buying or selling of government bonds by a central bank to change reserves'],
  ['Reserve requirement', 'the share of deposits that banks must hold rather than lend'],
  ['Exchange rate', 'the price of one currency in terms of another'],
  ['Trade deficit', 'a situation in which imports exceed exports'],
  ['Comparative advantage', 'the ability to produce a good at a lower opportunity cost than another producer'],
  ['Opportunity cost', 'the value of the next best alternative given up when making a choice'],
  ['Productivity', 'the amount of output produced per unit of input'],
  ['Economic growth', 'a sustained increase in an economy’s production of goods and services'],
  ['Human capital', 'the knowledge and skills that workers acquire through education and experience'],
];

export const LARGE_DECK_SLIDE_COUNT = TERMS.length;
export const LARGE_DECK_TERMS = TERMS.map(([term]) => term);

export function largeDeckSlides(): PptxSlide[] {
  return TERMS.map(([term, definition], i) => ({
    title: `${i + 1}. ${term}`,
    bullets: [
      `${term} is ${definition}.`,
      i > 0 ? `It builds on ${TERMS[i - 1]![0].toLowerCase()}.` : 'This lecture introduces the vocabulary of macroeconomics.',
    ],
    notes: `Speaker notes for slide ${i + 1}.`,
  }));
}

export function buildLargeDeck(): Uint8Array {
  return buildPptx(largeDeckSlides());
}
