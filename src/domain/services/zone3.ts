const zone3Columns = [2.3, 19.2, 36.1, 53.1, 70, 86.9];

export const zone3BedNumbers = Array.from({ length: 18 }, (_, index) => index + 1);

// Percentage coordinates from the Zone 3 plan, below its heading.
export const zone3MapLayout = Object.fromEntries(zone3BedNumbers.map((bedNumber) => {
  const bottomRow = bedNumber >= 13;
  const column = bottomRow ? bedNumber - 13 : Math.floor((bedNumber - 1) / 2);
  return [bedNumber, {
    left: zone3Columns[column],
    top: bottomRow ? 81.5 : bedNumber % 2 === 1 ? 1.8 : 42.2,
    width: 11,
    height: bottomRow ? 16 : 32.7
  }];
}));
