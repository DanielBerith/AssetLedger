
const amountFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export const Formats = {
  amount(value: number): string {
    return amountFormat.format(value);
  },

  count(count: number, singular: string, plural: string): string {
    return `${wholeFormat.format(count)} ${count === 1 ? singular : plural}`;
  },
};
