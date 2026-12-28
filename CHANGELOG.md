# Changelog

## 4.3.0

**You decide what is submitted**
- When an application is filled in, Hirivo asks on the page: **Submit application** or **Don't submit**. It sends exactly what you see, with your changes. You can switch this off in Settings.
- Filled forms wait in their own tabs. With eight waiting, Hirivo opens no more until you answer some.
- **Apply for me** opens the form straight away and fills it in before writing to anyone. The button shows how far it is.

**Forms**
- City boxes that search as you type are filled in (Greenhouse, Lever, Ashby), with your own city rather than the first one listed.
- Picks +91 for India in any country-code list, and leaves the code off the number when it has its own box.
- "Years of React" no longer gets your total years of experience. A skill your resume never mentions is none.
- Never makes up a US state for someone who lives elsewhere.

**Learning**
- Keeps what you type or change on a form and uses it on the next one. Your correction comes before Hirivo's answer.
- Adds details your profile was missing, such as your city.
- Written answers start from what the job needs and sound more like your own longer answers.

**LinkedIn jobs**
- Looks for the job's own form in the posting, on eight hiring systems and on the company's careers page.
- When only LinkedIn knows the form, opens the job for you to press Apply and takes over on the company's page. Says when a job is Easy Apply only.
- Checks that a job board really belongs to the company, and picks the closest title when several are alike.

## 4.2.0

**Filling applications**
- Fills the whole form: every step, questions that only appear after an answer, web components, rich-text boxes, and dropdowns in a background tab.
- Goes from a job page to its form, on hiring systems and, once you allow websites, on companies' own sites.
- When a form refuses an answer, reads why, fixes it and tries once more. Submit is never pressed more than twice.
- Asks you each question once. Your answer is kept on your computer, reused, and finishes the applications that were waiting for it.
- You can let it accept two routine boxes: a privacy notice, and "my answers are true". Off until you turn it on.
- Never types ID, bank or passport numbers. Leaves an answer to you when the employer asks for no AI.
- Attaches a cover letter when the form takes one as a file.
- **Shows its work.** The application opens in a tab where a card lists each step and a ring marks the field being answered, with a note on whether the answer came from your profile or was written from your resume. Text is typed out as you watch.
- Counts down five seconds before it presses Submit, if you're looking at the page, so you can stop it.
- Finds the resume box among several uploads, waits for the upload, and never submits a form without your resume.

**Writing**
- Picks the resume facts that fit each question and reads the whole job description.
- Checks every answer for claims your resume doesn't back, stock phrases and repeated stories, and rewrites what fails.
- **Connections messages are written for each job.** Hirivo reads the full posting, says what the company needs in one line, and adds only the resume lines that answer it. If nothing in your resume does, it says so and claims nothing. Medium (about 60 to 120 words) or Short (about 40).
- Choose which opening to write about when a company has several. It knows when you've already applied.
- LinkedIn notes no longer quote a resume line that has nothing to do with the job, or say you've applied when you may not have.

**Search**
- Reads the job boards of 388 companies directly, and adds every company it finds a link to.
- Seven more remote-job sites, posts on Bluesky, Mastodon and Hacker News, and Indian fresher-job blogs.

**Automation**
- Starts by itself when Chrome opens, and takes matches left over from the day before.
- Does the applications it can finish alone first. One summary notification instead of one per company.
- Only Hirivo's own pages can ask it to send mail or open tabs.
- Pause stops the job in hand at once. Before, it finished that job first.
- **Apply for me** goes to the front of the line. While Hirivo is paused, it can do just that one job.
- **Finish** opens the application with everything filled in again, instead of a blank form.
- Waits between companies only after something was sent, and Home says who is next and when.
- Home shows the application in progress, how many questions are answered, and a **Watch** button.
- An application you submit yourself is marked as applied.

## 4.1.0

**Search**
- Internships and jobs are asked for separately on every site that allows it, and one filter shows either or both.
- Finds roles under their other names ("LLM Engineer" for AI, "React Developer" for frontend). These score lower than your own words, and the match says which name it was.
- Once a posting has been read, the score uses the whole description: more of your skills count, and asking for years you don't have lowers it.
- Learns from what you save and dismiss, on your computer.
- One opening written differently on two sites shows once. One company can no longer fill the top of the list.
- A site that never answers is given up on, so it can't hold up the search. Adding jobs to an internship search keeps the internships already found.

**Screens**
- New look: the Inter font, clear sections, letter tiles for companies and people, and a dial for the match score.
- Hiding or saving a match can be undone. A search shows how far it is.
- Tracker is grouped: needs you, replied, in progress, closed.
- Home says what Hirivo is doing in plain words and how many internships and jobs are new.
- Matches has a search box, sorting, and filters for place, competition and pay.
- Connections writes each person several messages, sends from your Gmail, and reads jobs from a LinkedIn page you open.
- A screen that crashes shows a way to carry on.

**Project**
- Linting, a dependency check and a real-Chrome check run on every pull request. Pushing a version tag builds the store zip.
