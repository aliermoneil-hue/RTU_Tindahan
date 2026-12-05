import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import type { IconName } from '@/common/components/icons'
import { navigate, useRoute } from '@/common/router/router'
import { useAuth } from '@/features/authentication'
import { useTindahan } from '@/features/marketplace/context/TindahanContext'
import { Banderitas } from '@/common/components/Banderitas'
import './HelpCenterPage.css'

export interface HelpArticle {
  id: string
  title: string
  summary: string
  steps: string[]
}

export interface HelpSection {
  id: string
  code: string
  title: string
  subtitle: string
  icon: IconName
  requiresAdminConfirmation?: boolean
  articles: HelpArticle[]
  actions?: { label: string; route: string; icon?: IconName; authOnly?: boolean; staffOnly?: boolean }[]
}

export interface FaqEntry {
  id: string
  category: string
  q: string
  a: string
}

const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'getting-started',
    code: 'A',
    title: 'A. Getting Started',
    subtitle:
      'Pasig Campus only. In-person payment, no delivery or checkout fees. 3-step sign-up with 6-digit @rtu.edu.ph email verification code. Guest vs. Verified access. Sidebar (BUY / SELL / COMMUNITY / ADMIN) and Topbar (Search, Appearance Light/Dark/System, Messages, Notifications, Cart, Profile).',
    icon: 'home',
    actions: [
      { label: 'Browse All', route: 'browse', icon: 'grid' },
      { label: 'Official RTU Store', route: 'official', icon: 'store' },
    ],
    articles: [
      {
        id: 'what-is-rtu-tindahan',
        title: 'What is RTU Tindahan?',
        summary:
          'RTU Tindahan is the official campus marketplace for Rizal Technological University (Pasig Campus). It connects verified students, faculty, personnel, and the Business Affairs Unit (BAU) Official RTU Store.',
        steps: [
          'RTU Tindahan is Pasig Campus only. All transactions happen in person on campus.',
          'Pay in person only after inspecting the item or receiving the service - there are no delivery fees and no online checkout fees.',
          'Browse Official RTU Store merchandise managed by RTU administrators, Campus Seller items, and Campus Services.',
          'Coordinate campus pickups or campus deliveries directly with fellow RTU members.',
        ],
      },
      {
        id: 'create-and-verify-account',
        title: 'How to create and verify an account',
        summary:
          'Only verified RTU community members can buy, sell, post services, or join the campus forum.',
        steps: [
          'Click Create Account on the top navigation bar or landing page.',
          'Enter your full name, your official @rtu.edu.ph email address, your RTU Student/Employee ID number, and your college or department affiliation.',
          'Check your @rtu.edu.ph inbox for the 6-digit verification code and enter it to complete sign-up.',
          'Guest visitors can browse listings read-only. Verified members can buy, sell, post services, join the forum, and use Messages.',
          'Sign in with your verified credentials to unlock the Marketplace, Official RTU Store, Request Cart, My Shop, and Messages.',
        ],
      },
      {
        id: 'navigate-website',
        title: 'How to navigate the website & access the marketplace',
        summary:
          'RTU Tindahan organizes tools into four clear sidebar sections: BUY, SELL, COMMUNITY, and ADMIN (for staff).',
        steps: [
          'Use BUY ▸ Marketplace, Browse All, Campus Sellers, or Official RTU Store to discover items and services.',
          'Use SELL ▸ Sell an item or My shop (or Admin | RTU Shop for administrators) to post listings and manage incoming buyer requests.',
          'Use COMMUNITY for the campus forum, Help Center, and Appeals.',
          'Use ADMIN (staff only) for moderation, store management, and user tools.',
          'Use the topbar for Search, Appearance (Light / Dark / System), Messages, Notifications, Request Cart, and your Profile.',
        ],
      },
    ],
  },
  {
    id: 'buying-products',
    code: 'B',
    title: 'B. Buying Products & Buying Tips',
    subtitle:
      'Browsing & filters, Product Details, used book/manual checks, uniform size guide, Pickup vs. Delivery, Request Cart, two-sided pickup confirmation plus optional proof photo, verified ratings, and exporting completed transaction records.',
    icon: 'cart',
    actions: [
      { label: 'Marketplace', route: 'marketplace', icon: 'cart' },
      { label: 'My Orders', route: 'orders', icon: 'order', authOnly: true },
      { label: 'Request Cart', route: 'cart', icon: 'cart', authOnly: true },
    ],
    articles: [
      {
        id: 'browse-and-view-details',
        title: 'How to browse products and view product details',
        summary:
          'Filter by category, subcategory, condition, price range, or seller type to quickly find what you need for class.',
        steps: [
          'Open Marketplace or Browse All and select a category (such as Clothing and Accessories - Uniform, Books and Academic Materials, or RTU Merchandise).',
          'Click any product card to open the Product Detail page.',
          'Inspect all uploaded photos in the gallery, read the item condition and description, and check the seller’s campus rating and available schedule.',
        ],
      },
      {
        id: 'before-you-buy-used-book',
        title: 'Before you buy a used book or manual',
        summary:
          'Check the edition, page count, and condition. Ask for extra photos. Meet at the library or main lobby. Pay only after inspection.',
        steps: [
          'Confirm the edition and ISBN match your course requirement before committing to buy.',
          'Ask the seller for extra photos of the cover, title page, and any marked or highlighted pages.',
          'Check the page count and look for missing pages, water damage, or heavy writing.',
          'Arrange to meet at the RTU Pasig Campus library or main lobby - a safe, public campus spot.',
          'Inspect the item in person and pay only after you are satisfied with its condition.',
        ],
      },
      {
        id: 'uniform-size-guide',
        title: 'Uniform size guide',
        summary:
          'Use the campus store size chart, ask staff to measure, and size up when between sizes.',
        steps: [
          'Check the Official RTU Store size chart for chest, waist, hips, and inseam measurements before ordering.',
          'Ask store staff to measure you if you are unsure of your size.',
          'When you are between sizes, size up for a better fit - uniforms cannot be exchanged after purchase.',
          'Confirm the correct size before clicking Reserve for pickup or Add to request cart.',
        ],
      },
      {
        id: 'pickup-vs-delivery',
        title: 'Pickup vs. Delivery & Request Cart',
        summary:
          'Sellers configure whether their listing supports Pickup only, Delivery only, or Both. Use the Request Cart to group multiple items.',
        steps: [
          'On the Product Detail page, check the Fulfillment Method section to see what the seller offers.',
          'If the seller enabled Pickup only, Pickup is automatically selected. If Delivery only, Delivery is selected. If Both, choose either Pickup or Delivery.',
          'Pick an available date and time window that matches the seller’s selling days and hours.',
          'Choose a campus location (or select Others to write your specific campus room or spot).',
          'Add items to your Request Cart, review your Request Summary, confirm the campus meetup or delivery agreement, and click Send order request.',
        ],
      },
      {
        id: 'two-sided-pickup-confirmation',
        title: 'Two-sided pickup confirmation & optional proof photo',
        summary:
          'Both buyer and seller confirm the handover. You can add an optional pickup proof photo.',
        steps: [
          'After the meetup, both buyer and seller confirm the handover in the app.',
          'The buyer clicks Confirm pickup once the item has been inspected and received.',
          'The seller confirms from their side to mark the order as completed.',
          'Optionally attach a pickup proof photo to document the handover.',
          'Once confirmed, the order moves to Completed and unlocks verified 1-5 star ratings.',
        ],
      },
      {
        id: 'ratings-and-export',
        title: 'Verified ratings & exporting completed transaction records',
        summary:
          'Leave verified 1-5 star ratings after a completed order and export your transaction history.',
        steps: [
          'After an order is marked Completed, leave a verified 1-5 star rating for the seller.',
          'Ratings help other buyers trust sellers and keep the marketplace honest.',
          'Open BUY ▸ My Orders to view Active, Completed, and Cancelled orders.',
          'Check the Fulfillment badge (Pickup or Delivery) and scheduled campus location and time on each order.',
          'Use the export option in My Orders to download your completed transaction records as a CSV file.',
        ],
      },
    ],
  },
  {
    id: 'selling-products',
    code: 'C',
    title: 'C. Selling Products',
    subtitle:
      'Up to 10 photos, Adjust crop/zoom, Make main cover, variations & stock. Automatic safety-check notice. 3-5 working days moderator review. Manage My Shop: pause/resume/edit/delete, incoming orders, sales history & CSV export.',
    icon: 'tag',
    actions: [
      { label: 'Sell an Item', route: 'create', icon: 'tag', authOnly: true },
      { label: 'My Shop', route: 'shop', icon: 'shop', authOnly: true },
    ],
    articles: [
      {
        id: 'create-listing-and-upload-images',
        title: 'How to create a listing & upload up to 10 images',
        summary:
          'Sellers can list textbooks, uniforms, calculators, supplies, and campus essentials with up to 10 photos.',
        steps: [
          'Go to SELL ▸ Sell an item and select Sell a product.',
          'Enter an accurate title, choose the Category and Subcategory (for example, Clothing and Accessories - Uniform), select Condition, and write a clear description (at least 20 characters).',
          'Upload up to 10 photos (displayed as 0/10 Photos up to 10/10 Photos). Use Adjust to crop/zoom without leaving empty space, and use the navigation arrows or Make main to arrange the image order. Photo #1 is your primary marketplace cover.',
          'Optionally enable variations (such as Size or Color) with individual stock counts.',
        ],
      },
      {
        id: 'screening-and-review',
        title: 'Automatic safety check & 3-5 working days review',
        summary:
          'Your listing text is checked automatically for prohibited content. This is a notice, not a guarantee of quality or safety.',
        steps: [
          'After submitting, your listing text is checked automatically for prohibited content and policy issues.',
          'The safety-check notice informs you of potential issues but is not a guarantee of quality or safety.',
          'RTU administrators review every submission before it goes live publicly.',
          'The estimated review period is approximately 3-5 working days (estimated timeframe, not a guaranteed approval time).',
          'You will be notified in your Messages Inbox when your listing is approved or rejected.',
        ],
      },
      {
        id: 'manage-my-shop',
        title: 'How to manage My Shop listings and orders',
        summary:
          'Pause/resume/edit/delete listings, handle incoming orders, view sales history, and export CSV records.',
        steps: [
          'Open SELL ▸ My Shop to see your Overview, Incoming orders, Listings, and Shop ratings.',
          'Pause, resume, edit, or delete any of your active listings at any time.',
          'In Incoming orders, check whether the buyer selected Pickup or Delivery, then click Accept, Message, or Mark picked up.',
          'Review your sales history to track completed transactions and earnings.',
          'Export your sales records as a CSV file from My Shop for your own bookkeeping.',
        ],
      },
    ],
  },
  {
    id: 'services',
    code: 'D',
    title: 'D. Campus Services',
    subtitle:
      'Service type, billing unit, rate, up to 10 sample photos. Advance-only scheduling (no same-day booking). Pickup/Delivery options. Contacting providers.',
    icon: 'print',
    actions: [
      { label: 'Browse Services', route: 'browse', icon: 'grid' },
      { label: 'Offer a Service', route: 'create', icon: 'print', authOnly: true },
    ],
    articles: [
      {
        id: 'create-and-submit-service',
        title: 'How to create a service listing and submit for approval',
        summary:
          'Campus services such as printing, tutoring, ID photos, repairs, and commissions are listed with their own type, rate, and photos.',
        steps: [
          'Go to SELL ▸ Sell an item and switch the listing type to Offer a service.',
          'Provide your Service Name, Type of Service, billing unit (per page, per hour, per session, etc.), rate, and up to 10 sample photos.',
          'Select whether your service is fulfilled via Pickup/Meetup only, Campus Delivery only, or Both, along with your location (including Others) and available days.',
          'Submit for approval. RTU administrators review every submission before it goes live publicly (estimated 3-5 working days review period).',
        ],
      },
      {
        id: 'request-and-schedule-services',
        title: 'How buyers request, schedule, and communicate with service providers',
        summary:
          'Unlike physical items, services must always be scheduled in advance so the provider can prepare.',
        steps: [
          'Open any service listing to view what is included, sample work photos, and the provider’s available days.',
          'Choose your fulfillment method (Pickup or Delivery, depending on what the provider enabled) and click Request service or Add to request cart.',
          'Select an advance date from the provider’s available schedule. Same-day booking is disabled for services so providers have preparation time.',
          'Use Contact provider or Messages to share file specifications, tutoring topics, or layout instructions.',
        ],
      },
    ],
  },
  {
    id: 'official-rtu-store',
    code: 'E',
    title: 'E. Official RTU Store (BAU)',
    subtitle:
      'Official RTU Store vs. campus sellers (including pre-loved uniforms). TXN-... references and queue numbers. Live statuses: Request Received, Confirmed, On Hold, Ready for Pickup, Claimed, Cancelled. Store/item ordering windows and per-member limits. Claim at Pasig Campus Store window with RTU ID and exact cash.',
    icon: 'shield',
    actions: [
      { label: 'Official RTU Store', route: 'official', icon: 'shield' },
      { label: 'Store Orders', route: 'baoorders', icon: 'order', staffOnly: true },
      { label: 'Store Inventory', route: 'baostock', icon: 'box', staffOnly: true },
    ],
    articles: [
      {
        id: 'what-is-official-store',
        title: 'What the Official RTU Store is & how to browse official products',
        summary:
          'The Official RTU Store page exclusively displays authentic university merchandise managed and sold by authorized RTU administrators.',
        steps: [
          'Open BUY ▸ Official RTU Store from the sidebar. All items are administrator-managed university stock.',
          'The Official RTU Store is separate from campus sellers. Campus-sold pre-loved uniforms remain in the Campus Marketplace under Browse All or Campus Sellers.',
          'Only authorized RTU administrators publish and manage products in the Official RTU Store.',
        ],
      },
      {
        id: 'official-store-orders-and-pickup',
        title: 'How to place an Official RTU Store order and check ticket status',
        summary:
          'Official RTU Store requests generate a TXN-... reference and queue number tracked through live statuses.',
        steps: [
          'Select your size or variation on an Official RTU Store item and click Reserve for pickup or Add to request cart.',
          'Submit your request to receive a TXN-... reference and a queue number for your order.',
          'Check live statuses in BUY ▸ My Orders: Request Received, Confirmed, On Hold, Ready for Pickup, Claimed, or Cancelled.',
          'Store ordering windows and per-student limits apply to each item. Check the item page before ordering.',
          'Bring your RTU Student ID and exact cash to the Pasig Campus Store window on your assigned pickup date to claim your order.',
        ],
      },
    ],
  },
  {
    id: 'messaging-notifications',
    code: 'F',
    title: 'F. Messaging & Notifications',
    subtitle:
      'Using the Inbox, listing/order context chips, emoji reactions, bell notifications, two-way chats on rejected listings, and single-message privacy when reporting a conversation.',
    icon: 'msg',
    actions: [
      { label: 'Open Messages', route: 'messages', icon: 'msg', authOnly: true },
    ],
    articles: [
      {
        id: 'how-to-use-inbox',
        title: 'How to use the Inbox',
        summary:
          'The Messages page keeps all your order chats, product inquiries, and administrative listing reviews in one place.',
        steps: [
          'Open your Inbox from the topbar Messages icon.',
          'Each conversation shows a context chip linking to the specific Listing, Service, Order, or Admin Review.',
          'Use two-way chats to coordinate with buyers, sellers, and administrators.',
        ],
      },
      {
        id: 'rejected-listing-chat',
        title: 'Two-way chats on rejected listings',
        summary:
          'When an administrator rejects a listing, their feedback is delivered as a two-way Inbox conversation.',
        steps: [
          'Open the rejected-listing conversation in your Inbox.',
          'Read the administrator’s note explaining what needs to be fixed.',
          'Reply directly to the administrator, edit your listing in My Shop, and resubmit for review.',
        ],
      },
      {
        id: 'chat-reactions',
        title: 'Emoji reactions and notifications',
        summary:
          'React to individual messages with emojis and track alerts with the bell icon.',
        steps: [
          'Hover over (or tap) any chat message bubble to reveal the reaction button.',
          'Pick an emoji (👍, ❤️, 😊, 😮, 🙏, 🎉) to add or toggle your reaction without covering the message text.',
          'Click the Bell icon to inspect unread notifications for order updates, messages, forum replies, and listing approvals or rejections.',
        ],
      },
      {
        id: 'report-message-privacy',
        title: 'Single-message privacy when reporting a conversation',
        summary:
          'When you report a message, only that single reported message is shown to moderators.',
        steps: [
          'Open the conversation and find the message you want to report.',
          'Use the report option on that message.',
          'Moderators see only the reported message, not the entire conversation history.',
        ],
      },
    ],
  },
  {
    id: 'guidelines',
    code: 'G',
    title: 'G. Community Guidelines & Prohibited Items',
    subtitle:
      'Honest condition, meet at visible Pasig Campus spots, pay in person, respectful conduct, full prohibited list, and buyer/seller responsibilities.',
    icon: 'flag',
    requiresAdminConfirmation: true,
    actions: [],
    articles: [
      {
        id: 'community-guidelines',
        title: 'Community Guidelines',
        summary:
          'Core rules for buying, selling, meeting, and paying on RTU Tindahan.',
        steps: [
          'Honest condition: state the real condition, edition, size, defects, and what is included in every listing.',
          'Meet at visible Pasig Campus spots such as the library or main lobby. Never meet off-campus or in secluded areas.',
          'Pay in person only after inspecting the item or receiving the service. No online checkout fees or off-platform payments.',
          'Respectful conduct: keep all chat messages, forum posts, and reviews courteous and free from harassment, spam, or discrimination.',
          'Honor agreed pickup/delivery windows. Communicate promptly if you need to reschedule. Never place prank or fraudulent reservations.',
        ],
      },
      {
        id: 'prohibited-items',
        title: 'Prohibited Items',
        summary:
          'These items and services are strictly prohibited on RTU Tindahan.',
        steps: [
          'Exam answers, test papers, or any academic dishonesty services.',
          'Medicines, supplements, or regulated health products (prescription or over-the-counter).',
          'Vaping, tobacco, or alcohol products.',
          'Tickets resold above face value.',
          'Weapons or dangerous items.',
          'Counterfeit Official RTU merchandise.',
          'Anything unsafe to hand over on campus.',
        ],
      },
      {
        id: 'buyer-seller-responsibilities',
        title: 'Buyer & Seller Responsibilities',
        summary:
          'What each side commits to when using RTU Tindahan.',
        steps: [
          'Seller Responsibilities: Keep stock counts accurate, honor agreed pickup/delivery windows, and update or pause listings when unavailable.',
          'Buyer Responsibilities: Show up on time at the agreed campus location, communicate promptly if you need to reschedule, and inspect items before paying.',
          'Proper Use of the Platform: Do not share external payment phishing links or attempt to bypass campus safety rules.',
        ],
      },
    ],
  },
  {
    id: 'reporting-appeals',
    code: 'H',
    title: 'H. Concerns, Reporting, Appeals & Moderation',
    subtitle:
      'Report a listing or member, order/meetup problems, forum posts, single-message privacy, filing an Appeal, Moderation & Approval Guide, and Violations & Consequences.',
    icon: 'shield',
    requiresAdminConfirmation: true,
    actions: [
      { label: 'File an Appeal', route: 'appeal', icon: 'send' },
      { label: 'Listing Approval', route: 'moderation', icon: 'check', staffOnly: true },
      { label: 'Forum Reports', route: 'forum-reports', icon: 'flag', staffOnly: true },
      { label: 'Message Reports', route: 'message-reports', icon: 'msg', staffOnly: true },
      { label: 'Appeals Queue', route: 'appeals', icon: 'msg', staffOnly: true },
    ],
    articles: [
      {
        id: 'reporting-listing-member',
        title: 'Reporting a Listing or Member',
        summary:
          'Use the Report page to report a listing or member for policy violations.',
        steps: [
          'Open the listing or member profile and click Report.',
          'Choose a reason and add details about what you observed.',
          'Submit the report. Moderators review it and the reported person is never told who reported them.',
        ],
      },
      {
        id: 'reporting-order-meetup',
        title: 'Order & Meetup Problems',
        summary:
          'Report order or meetup issues from My Orders or Incoming Orders.',
        steps: [
          'Open BUY ▸ My Orders or SELL ▸ My Shop ▸ Incoming Orders.',
          'Find the order with the problem and click Report.',
          'Describe what happened (no-show, wrong item, unsafe meetup, etc.).',
          'Moderators review and may contact both parties.',
        ],
      },
      {
        id: 'reporting-forum',
        title: 'Reporting Forum Posts & Comments',
        summary:
          'Flag community forum posts or comments that violate the guidelines.',
        steps: [
          'Open the forum post or comment and click the Report button.',
          'Select a reason and submit.',
          'Moderators review the reported content and take appropriate action.',
        ],
      },
      {
        id: 'reporting-message-privacy',
        title: 'Single Message Privacy When Reporting',
        summary:
          'When you report a single chat message, only that message is shown to moderators.',
        steps: [
          'Open the conversation and find the message to report.',
          'Use the report option on that specific message.',
          'Moderators see only the reported message, not the full conversation history.',
        ],
      },
      {
        id: 'filing-an-appeal',
        title: 'Filing an Appeal',
        summary:
          'Appeal a rejected listing, removed post/comment, or suspended account on the Appeal page.',
        steps: [
          'Open the Appeal page and describe why the decision should be reviewed.',
          'For a suspended account, provide your RTU email and password so the appeal can be filed without signing in.',
          'A different moderator (not the one who made the original decision) reviews your appeal.',
          'You receive a notification with the outcome.',
        ],
      },
      {
        id: 'moderation-approval-guide',
        title: 'Moderation & Approval Guide (Staff)',
        summary:
          'How staff review listings: read evidence, approve honest allowed items, reject violations with a clear note.',
        steps: [
          'Read the listing and screening evidence before deciding.',
          'Approve honest, allowed items immediately so they go live publicly.',
          'Reject violations with a clear note sent to the seller and recorded in the audit log.',
          'The rejection note opens a two-way Inbox conversation so the seller can ask questions and resubmit.',
        ],
      },
      {
        id: 'violations-consequences',
        title: 'Violations & Consequences',
        summary:
          'Graduated enforcement actions for rule violations, rejected listings, and repeat offenses.',
        steps: [
          'Listing Rejection: Items with incomplete descriptions, unclear photos, or policy issues are rejected during review.',
          'Listing Removal: Active listings found with prohibited items or misleading information may be removed immediately.',
          'Temporary Restriction / Suspension: Repeated violations, failed meetups, or disrespectful conduct may result in temporary restriction or suspension of selling privileges.',
          'Permanent Suspension / Escalation: Severe violations, fraud, or university conduct code violations may lead to permanent suspension and referral to the appropriate RTU office.',
        ],
      },
    ],
  },
  {
    id: 'privacy',
    code: 'I',
    title: 'I. Privacy & Data Protection',
    subtitle:
      'Collected data summary, automatic safety-check privacy, retention periods, account deletion/scrubbing, and data protection contacts.',
    icon: 'info',
    actions: [
      { label: 'Full Privacy Notice', route: 'privacy', icon: 'info' },
    ],
    articles: [
      {
        id: 'collected-data',
        title: 'Collected Data Summary',
        summary:
          'RTU Tindahan collects account details, listing data, order records, messages, and forum activity.',
        steps: [
          'Account details: name, @rtu.edu.ph email, RTU ID number, college/department, and role.',
          'Listing data: title, description, photos, price, condition, category, and fulfillment options.',
          'Order records: buyer/seller emails, meetup details, pickup/delivery choices, status, and references.',
          'Messages and forum activity: conversations, reactions, and posts you create.',
        ],
      },
      {
        id: 'screening-privacy',
        title: 'Automatic Safety Check Privacy',
        summary:
          'Only listing/post text is sent for the automatic safety check. Your email, name, phone number, and photos are never sent.',
        steps: [
          'When you submit a listing or forum post, only the text content is checked for prohibited items.',
          'Your email address, name, phone number, and uploaded photos are never sent to the safety check.',
          'The safety check is a notice about potential issues, not a guarantee of quality or safety.',
        ],
      },
      {
        id: 'retention-periods',
        title: 'Retention Periods',
        summary:
          'Data is kept as long as needed for platform operation and legal compliance.',
        steps: [
          'Account and listing data is retained while your account is active.',
          'Order and message records are kept for dispute resolution and platform safety.',
          'Inactive or deleted accounts are scrubbed according to the retention schedule.',
        ],
      },
      {
        id: 'account-deletion',
        title: 'Account Deletion & Scrubbing',
        summary:
          'You can request account deletion, which scrubs your personal data from the platform.',
        steps: [
          'Contact support through Messages to request account deletion.',
          'Your personal data is scrubbed from active records.',
          'Some records may be retained briefly for legal or safety compliance.',
        ],
      },
      {
        id: 'data-protection-contacts',
        title: 'Data Protection Contacts',
        summary:
          'Questions about your data? Contact the project adviser or the National Privacy Commission (NPC).',
        steps: [
          'Project adviser: reach out through your RTU college or department office.',
          'National Privacy Commission (NPC): file a privacy complaint or inquiry at the NPC office or website.',
          'Include your RTU email and a clear description of your privacy concern.',
        ],
      },
    ],
  },
]

const FAQ_ITEMS: FaqEntry[] = [
  {
    id: 'faq-1',
    category: 'Selling Products',
    q: 'How long does product or service approval take?',
    a: 'Campus seller product and service submissions are reviewed by RTU administrators before going live. The estimated review period is approximately 3-5 working days (estimated timeframe, not a guaranteed approval time).',
  },
  {
    id: 'faq-2',
    category: 'Selling Products',
    q: 'What does the automatic safety check look for?',
    a: 'Only listing/post text is checked for prohibited items. Your email, name, phone number, and photos are never sent to the safety check. The safety check is a notice, not a guarantee of quality or safety.',
  },
  {
    id: 'faq-3',
    category: 'Selling Products',
    q: 'Why was my listing rejected, and how can I appeal?',
    a: 'Rejections include a clear note sent to your Notifications and Inbox. Reply to the administrator in the two-way conversation, fix your listing in My Shop, and resubmit. Or file an Appeal on the Appeal page for review by a different moderator.',
  },
  {
    id: 'faq-4',
    category: 'Selling Products',
    q: 'How many images can I upload per listing?',
    a: 'You can upload up to 10 images per product or service listing (0/10 Photos up to 10/10 Photos). Use Adjust to crop/zoom, and Make main to set your cover photo. Photo #1 is your primary marketplace cover.',
  },
  {
    id: 'faq-5',
    category: 'Buying Products',
    q: 'How do I choose between Delivery and Pickup?',
    a: 'Sellers configure Pickup only, Delivery only, or Both. On the Product page or Request Cart, choose from the options the seller enabled. Select Others under campus location to type your specific room or spot.',
  },
  {
    id: 'faq-6',
    category: 'Buying Products',
    q: 'How does two-sided pickup confirmation work?',
    a: 'After the meetup, both buyer and seller confirm the handover. The buyer clicks Confirm pickup after inspecting and receiving the item. Optionally attach a pickup proof photo. Once confirmed, the order is Completed and unlocks verified 1-5 star ratings.',
  },
  {
    id: 'faq-7',
    category: 'Services',
    q: 'Can I book a service for today?',
    a: 'No. Services must always be scheduled in advance from the provider’s available days. Same-day booking is disabled so providers have preparation time. Physical products may be picked up same-day if the seller’s time window is still open.',
  },
  {
    id: 'faq-8',
    category: 'Official RTU Store',
    q: 'What is the difference between Official RTU Store and campus seller uniforms?',
    a: 'The Official RTU Store sells brand-new, official university items managed by RTU administrators. Campus-sold pre-loved uniforms are in the Campus Marketplace under Browse All or Campus Sellers.',
  },
  {
    id: 'faq-9',
    category: 'Messaging & Safety',
    q: 'How do I report a problem or a suspicious listing?',
    a: 'Use Report on a listing or member profile, report an order from My Orders or Incoming Orders, flag a forum post/comment, or report a single chat message (only that message is shown to moderators).',
  },
  {
    id: 'faq-10',
    category: 'Account Privacy',
    q: 'How is my data protected, and can I delete my account?',
    a: 'Only listing/post text is sent for the safety check - never your email, name, phone, or photos. Contact support via Messages to request account deletion. For privacy concerns, contact your project adviser or the National Privacy Commission (NPC).',
  },
]

const ALL_NAV_KEYS = [...HELP_SECTIONS.map((s) => s.id), 'faq']

export function HelpCenterPage() {
  const { user } = useAuth()
  const { isStaffUser } = useTindahan()
  const { params } = useRoute()
  const openStaffMessages = () => {
    if (!user) {
      navigate('login')
      return
    }
    navigate(isStaffUser ? 'messages' : 'messages?support=admin')
  }
  const [searchQuery, setSearchQuery] = useState('')
  const [activeSectionId, setActiveSectionId] = useState<string>(
    params.get('section') || 'getting-started'
  )
  const [openFaqIds, setOpenFaqIds] = useState<Record<string, boolean>>({
    'faq-1': true,
    'faq-2': true,
  })

  const [catMenuOpen, setCatMenuOpen] = useState(false)
  const catDropdownRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const onHashChange = () => {
      const raw = window.location.hash.replace(/^#\/?/, '')
      const [, query = ''] = raw.split('?')
      const section = new URLSearchParams(query).get('section')
      if (section) {
        setActiveSectionId(section)
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  // Close mobile category dropdown on outside mousedown/touchstart and Escape
  useEffect(() => {
    if (!catMenuOpen) return
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      if (catDropdownRef.current && !catDropdownRef.current.contains(e.target as Node)) {
        setCatMenuOpen(false)
      }
    }
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCatMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('touchstart', handleClickOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('touchstart', handleClickOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [catMenuOpen])

  const trimmedQuery = searchQuery.trim().toLowerCase()

  const filteredSections = useMemo(() => {
    if (!trimmedQuery) return HELP_SECTIONS
    return HELP_SECTIONS.map((sec) => {
      const matchingArticles = sec.articles.filter(
        (art) =>
          art.title.toLowerCase().includes(trimmedQuery) ||
          art.summary.toLowerCase().includes(trimmedQuery) ||
          art.steps.some((s) => s.toLowerCase().includes(trimmedQuery)),
      )
      return { ...sec, articles: matchingArticles }
    }).filter((sec) => sec.articles.length > 0)
  }, [trimmedQuery])

  const filteredFaqs = useMemo(() => {
    if (!trimmedQuery) return FAQ_ITEMS
    return FAQ_ITEMS.filter(
      (f) =>
        f.q.toLowerCase().includes(trimmedQuery) ||
        f.a.toLowerCase().includes(trimmedQuery) ||
        f.category.toLowerCase().includes(trimmedQuery),
    )
  }, [trimmedQuery])

  const currentSection =
    HELP_SECTIONS.find((s) => s.id === activeSectionId) || HELP_SECTIONS[0]
  const currentIdx = ALL_NAV_KEYS.indexOf(activeSectionId)
  const prevKey = currentIdx > 0 ? ALL_NAV_KEYS[currentIdx - 1] : null
  const nextKey =
    currentIdx >= 0 && currentIdx < ALL_NAV_KEYS.length - 1
      ? ALL_NAV_KEYS[currentIdx + 1]
      : null

  const labelForNavKey = (key: string) => {
    if (key === 'faq') return 'J. Frequently Asked Questions'
    return HELP_SECTIONS.find((s) => s.id === key)?.title || 'Section'
  }

  const codeForNavKey = (key: string) => {
    return (
      HELP_SECTIONS.find((s) => s.id === key)?.code ||
      labelForNavKey(key).split('.')[0].trim()
    )
  }

  const toggleFaq = (id: string) => {
    setOpenFaqIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const handleShortcutClick = (action: {
    label: string
    route: string
    icon?: IconName
    authOnly?: boolean
    staffOnly?: boolean
  }) => {
    if (action.staffOnly && !isStaffUser) return
    if (action.authOnly && !user) {
      navigate('login')
      return
    }
    navigate(action.route)
  }

  return (
    <div className="hc-page">
      {/* Breadcrumb navigation */}
      <div className="crumbs">
        <button
          type="button"
          onClick={() => navigate(user ? 'marketplace' : 'landing')}
        >
          {user ? 'Marketplace' : 'Home'}
        </button>{' '}
        / <span>Help Center</span>
        {!trimmedQuery ? (
          <>
            {' '}
            / <span>{labelForNavKey(activeSectionId)}</span>
          </>
        ) : null}
      </div>

      {/* Clean Search Hero */}
      <section className="hc-hero" aria-label="Help Center search">
        <Banderitas compact opacity={0.75} surface="dark" variant="corner-left" />
        <Banderitas opacity={0.85} surface="dark" variant="corner-right" />
        <div className="hc-hero-top">
          <span className="hc-hero-eyebrow">
            <Icon name="shield" size="sm" />
            RTU TINDAHAN HELP CENTER & USER MANUAL
          </span>
        </div>
        <h1>How can we help you today?</h1>
        <p>
          Find step-by-step instructions on buying, selling, pickup and delivery options,
          the 3–5 working day review process, and Official RTU Store orders.
        </p>

        <div className="hc-search-wrap" role="search">
          <Icon name="search" size="sm" />
          <input
            type="search"
            placeholder="Search help articles or FAQs (e.g. Delivery or Pickup, 10 photos, 3-5 working days)..."
            aria-label="Search Help Center"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="hc-search-clear"
              onClick={() => setSearchQuery('')}
            >
              Clear
            </button>
          )}
        </div>

        <div className="hc-quick-chips">
          <span className="tiny" style={{ color: 'rgba(255,255,255,0.75)' }}>
            Quick links:
          </span>
          {(
            [
              ['Community Guidelines', 'guidelines'],
              ['Prohibited Items', 'guidelines'],
              ['Report / Appeal', 'reporting-appeals'],
              ['Pickup & Delivery', 'buying-products'],
              ['Official RTU Store', 'official-rtu-store'],
              ['FAQs', 'faq'],
            ] as const
          ).map(([label, secId]) => (
            <button
              key={label}
              type="button"
              className="hc-quick-chip"
              onClick={() => {
                setSearchQuery('')
                setActiveSectionId(secId)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Main Two-Column Portal Layout */}
      <div className="hc-layout">
        {/* Left Sidebar Category Navigation */}
        <aside className="card hc-sidebar" aria-label="Manual categories">
          <div className="hc-sidebar-head">Categories (A - J)</div>
          {HELP_SECTIONS.map((sec) => {
            const on = !trimmedQuery && activeSectionId === sec.id
            return (
              <button
                key={sec.id}
                type="button"
                className={`hc-nav-btn ${on ? 'on' : ''}`.trim()}
                onClick={() => {
                  setSearchQuery('')
                  setActiveSectionId(sec.id)
                }}
              >
                <span className="hc-nav-ic">
                  <Icon name={sec.icon} size="sm" />
                </span>
                <span className="hc-nav-title">{sec.title}</span>
              </button>
            )
          })}
          <button
            type="button"
            className={`hc-nav-btn ${!trimmedQuery && activeSectionId === 'faq' ? 'on' : ''}`.trim()}
            onClick={() => {
              setSearchQuery('')
              setActiveSectionId('faq')
            }}
          >
            <span className="hc-nav-ic">
              <Icon name="info" size="sm" />
            </span>
            <span className="hc-nav-title">J. Frequently Asked Questions</span>
          </button>

          <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '10px 0 6px' }} />
          <div className="stack" style={{ padding: '4px 8px', gap: 6 }}>
            <b className="tiny">Need direct assistance?</b>
            <p className="tiny muted" style={{ margin: 0 }}>
              Reach out to RTU staff or the Campus Store through your Messages Inbox.
            </p>
            {user ? (
              <button
                type="button"
                className="btn ghost sm"
                onClick={openStaffMessages}
              >
                <Icon name="msg" size="sm" />
                Open Messages
              </button>
            ) : (
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => navigate('login')}
              >
                Sign in to message staff
              </button>
            )}
          </div>
        </aside>

        {/* Mobile category dropdown trigger */}
        <div className="hc-cat-dropdown" ref={catDropdownRef}>
          <button
            type="button"
            className="hc-cat-trigger"
            aria-haspopup="listbox"
            aria-expanded={catMenuOpen}
            onClick={() => setCatMenuOpen((prev) => !prev)}
          >
            <span className="hc-cat-label">
              <span className="hc-cat-badge">
                <Icon name={currentSection.icon} size="sm" />
              </span>
              {labelForNavKey(activeSectionId)}
            </span>
            <Icon name="chev" size="sm" className="hc-cat-chevron" />
          </button>
          {catMenuOpen && (
            <div className="hc-cat-menu" role="listbox">
              {HELP_SECTIONS.map((sec) => {
                const on = activeSectionId === sec.id
                return (
                  <button
                    key={sec.id}
                    type="button"
                    role="option"
                    aria-selected={on}
                    className={`hc-cat-option ${on ? 'on' : ''}`.trim()}
                    onClick={() => {
                      setSearchQuery('')
                      setActiveSectionId(sec.id)
                      setCatMenuOpen(false)
                    }}
                  >
                    <span className="hc-cat-option-label">
                      <span className="hc-cat-option-ic">
                        <Icon name={sec.icon} size="sm" />
                      </span>
                      {sec.title}
                    </span>
                  </button>
                )
              })}
              <button
                type="button"
                role="option"
                aria-selected={activeSectionId === 'faq'}
                className={`hc-cat-option ${activeSectionId === 'faq' ? 'on' : ''}`.trim()}
                onClick={() => {
                  setSearchQuery('')
                  setActiveSectionId('faq')
                  setCatMenuOpen(false)
                }}
              >
                <span className="hc-cat-option-label">
                  <span className="hc-cat-option-ic">
                    <Icon name="info" size="sm" />
                  </span>
                  J. Frequently Asked Questions
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Right Article & FAQ Reader */}
        <div className="stack" style={{ gap: 14 }}>
          {trimmedQuery ? (
            <>
              <div className="card row between wrap">
                <div>
                  <b>Search results for “{searchQuery}”</b>
                  <p className="tiny muted" style={{ margin: 0 }}>
                    Showing {filteredSections.reduce((a, s) => a + s.articles.length, 0)} guide(s)
                    and {filteredFaqs.length} FAQ(s).
                  </p>
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setSearchQuery('')}
                >
                  Clear search
                </button>
              </div>

              {filteredSections.map((sec) => (
                <div key={sec.id} className="stack" style={{ gap: 10 }}>
                  <b className="small muted">{sec.title}</b>
                  {sec.articles.map((art) => (
                    <article key={art.id} className="hc-topic-card">
                      <h3>{art.title}</h3>
                      <p className="hc-topic-summary">{art.summary}</p>
                      <ol className="hc-step-list">
                        {art.steps.map((st, idx) => (
                          <li key={idx}>{st}</li>
                        ))}
                      </ol>
                    </article>
                  ))}
                </div>
              ))}

              {filteredFaqs.length > 0 && (
                <div className="stack" style={{ gap: 8 }}>
                  <b className="small muted">Frequently Asked Questions</b>
                  <div className="hc-faq-list">
                    {filteredFaqs.map((faq) => {
                      const isOpen = Boolean(openFaqIds[faq.id])
                      return (
                        <div
                          key={faq.id}
                          className={`hc-faq-item ${isOpen ? 'open' : ''}`.trim()}
                        >
                          <button
                            type="button"
                            className="hc-faq-q"
                            aria-expanded={isOpen}
                            onClick={() => toggleFaq(faq.id)}
                          >
                            <span>
                              <span className="pill" style={{ marginRight: 8 }}>
                                {faq.category}
                              </span>
                              {faq.q}
                            </span>
                            <span className="hc-faq-toggle" aria-hidden="true">
                              <Icon name="chev" size="sm" />
                            </span>
                          </button>
                          {isOpen && <div className="hc-faq-a">{faq.a}</div>}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {!filteredSections.length && !filteredFaqs.length && (
                <div
                  className="card stack"
                  style={{ alignItems: 'center', padding: 36, textAlign: 'center' }}
                >
                  <b>No matching help articles found</b>
                  <p className="small muted">
                    Try searching for keywords like "pickup", "delivery", "photos", "approval", or
                    "uniform".
                  </p>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setSearchQuery('')}
                  >
                    Reset search
                  </button>
                </div>
              )}
            </>
          ) : activeSectionId === 'faq' ? (
            <>
              <div className="card hc-section-head">
                <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
                  <span className="hc-section-badge">
                    <Icon name="info" />
                  </span>
                  <div>
                    <span className="eyebrow">SECTION J</span>
                    <h2 style={{ fontSize: 19, margin: '2px 0 4px' }}>
                      J. Frequently Asked Questions (FAQ)
                    </h2>
                    <p className="small muted" style={{ margin: 0 }}>
                      Click any question below to expand the answer.
                    </p>
                  </div>
                </div>
                <div className="hc-shortcuts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      if (!user) {
                        navigate('login')
                        return
                      }
                      openStaffMessages()
                    }}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <Icon name="msg" size="sm" />
                    Contact Staff
                  </button>
                </div>
              </div>

              <div className="hc-faq-list">
                {FAQ_ITEMS.map((faq) => {
                  const isOpen = Boolean(openFaqIds[faq.id])
                  return (
                    <div
                      key={faq.id}
                      className={`hc-faq-item ${isOpen ? 'open' : ''}`.trim()}
                    >
                      <button
                        type="button"
                        className="hc-faq-q"
                        aria-expanded={isOpen}
                        onClick={() => toggleFaq(faq.id)}
                      >
                        <span>
                          <span className="pill" style={{ marginRight: 8 }}>
                            {faq.category}
                          </span>
                          {faq.q}
                        </span>
                        <span className="hc-faq-toggle" aria-hidden="true">
                          <Icon name="chev" size="sm" />
                        </span>
                      </button>
                      {isOpen && <div className="hc-faq-a">{faq.a}</div>}
                    </div>
                  )
                })}
              </div>
            </>
          ) : (
            <>
              <div className="card stack" style={{ gap: 10, padding: '18px 20px' }}>
                <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
                  <span className="hc-section-badge">
                    <Icon name={currentSection.icon} />
                  </span>
                  <div>
                    <span className="eyebrow">SECTION {currentSection.code}</span>
                    <h2 style={{ fontSize: 19, margin: '2px 0 4px' }}>
                      {currentSection.title}
                    </h2>
                    <p className="small muted" style={{ margin: 0 }}>
                      {currentSection.subtitle}
                    </p>
                  </div>
                </div>

                {currentSection.requiresAdminConfirmation && (
                  <div className="note blue">
                    <Icon name="info" size="sm" />
                    <span className="small">
                      <b>Administrative Policy Notice:</b> The operational rules and enforcement
                      consequences outlined below reflect RTU Tindahan's platform moderation
                      workflow. Specific campus disciplinary policies and sanction durations remain
                      subject to confirmation by authorized RTU administrators.
                    </span>
                  </div>
                )}

                {currentSection.actions && currentSection.actions.length > 0 && (
                  <div className="hc-shortcuts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
                    {currentSection.actions!
                      .filter((a) => !(a.staffOnly && !isStaffUser))
                      .map((action) => (
                        <button
                          key={action.label}
                          type="button"
                          className="btn ghost sm"
                          onClick={() => handleShortcutClick(action)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                        >
                          {action.icon && <Icon name={action.icon} size="sm" />}
                          {action.label}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {currentSection.articles.map((art) => (
                <article key={art.id} className="hc-topic-card">
                  <h3>{art.title}</h3>
                  <p className="hc-topic-summary">{art.summary}</p>
                  <ol className="hc-step-list">
                    {art.steps.map((st, idx) => (
                      <li key={idx}>{st}</li>
                    ))}
                  </ol>
                </article>
              ))}
            </>
          )}

          {/* Clean Previous / Next Section Pager */}
          {!trimmedQuery && (
            <div className="hc-pager">
              {prevKey ? (
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-label={`Previous section: ${labelForNavKey(prevKey)}`}
                  onClick={() => {
                    setActiveSectionId(prevKey)
                  }}
                >
                  <span className="hc-pager-full"><Icon name="triL" size={11} />{labelForNavKey(prevKey)}</span>
                  <span className="hc-pager-short"><Icon name="triL" size={11} />{codeForNavKey(prevKey)}</span>
                </button>
              ) : (
                <span />
              )}
              {nextKey ? (
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-label={`Next section: ${labelForNavKey(nextKey)}`}
                  onClick={() => {
                    setActiveSectionId(nextKey)
                  }}
                >
                  <span className="hc-pager-full">{labelForNavKey(nextKey)}<Icon name="triR" size={11} /></span>
                  <span className="hc-pager-short">{codeForNavKey(nextKey)}<Icon name="triR" size={11} /></span>
                </button>
              ) : (
                <span />
              )}
            </div>
          )}
          {/* Mobile-only direct assistance card (hidden on desktop > 920px) */}
          <div className="hc-mobile-assist">
            <b className="tiny">Need direct assistance?</b>
            <p className="tiny muted" style={{ margin: 0 }}>
              Reach out to RTU staff or the Campus Store through your Messages Inbox.
            </p>
            {user ? (
              <button
                type="button"
                className="btn ghost sm"
                onClick={openStaffMessages}
              >
                <Icon name="msg" size="sm" />
                Open Messages
              </button>
            ) : (
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => navigate('login')}
              >
                Sign in to message staff
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
