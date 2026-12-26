// Everything you may need to change for the event is in this one file.
// Fees are in rupees. The server charges from this list, never from the browser.
module.exports = {
  name: 'Dusk to Dawn Ultra',
  tagline: 'The Zero Altitude Ultra',
  date: '2027-04-19',         // YYYY-MM-DD. Ages are checked on this date.
  venue: 'Padubidri Beach Front, Udupi district, Karnataka',
  gstPercent: 0,              // 0 = fees below are the final price. 18 = add 18% GST on top.
  contactPhone: '98440 92027',
  kit: ['T-shirt', 'Bib', 'Aid stations', 'Snacks', 'Dinner', 'Post-run meal', 'Finisher medal'],
  categories: [
    { id: '12h', name: '12 Hour Ultra', minAge: 18, fee: 5500, report: '5:00 PM', start: '6:00 PM', end: '6:00 AM',
      note: 'Cover 50K within 8 hours to continue', certificate: 'Finisher certificate from a 60K or longer ultra, a 12-hour run or any ultra distance' },
    { id: '50k', name: '50K Ultra', minAge: 18, fee: 3500, report: '5:30 PM', start: '6:30 PM', end: '3:30 AM',
      note: 'Cut-off 9 hours', certificate: 'Certificate for a 30K in 4 hours, a full marathon in 6 hours or any ultra distance' },
    { id: '21k', name: '21K', minAge: 18, fee: 1500, groupFee: 5600, report: '6:00 PM', start: '7:00 PM', end: '11:00 PM', note: 'Cut-off 4 hours' },
    { id: '10k', name: '10K', minAge: 14, fee: 900, groupFee: 3400, report: '8:00 PM', start: '9:15 PM', end: '11:30 PM', note: 'Timed run' },
    { id: '5k', name: '5K', minAge: 6, fee: 700, groupFee: 2200, report: '9:00 PM', start: '10:00 PM', end: '11:30 PM', note: 'Cut-off 90 minutes' },
    { id: '3k', name: '3K Fun Run', minAge: 5, fee: 400, groupFee: 1400, report: '7:30 PM', start: '8:00 PM', end: '9:00 PM', note: 'Fun run' }
  ],
  groupSize: 4,
  tshirtSizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL']
};
