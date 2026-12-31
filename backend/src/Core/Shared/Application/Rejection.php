<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Why a guarded public request was refused: the value is the safe machine-readable `code` of the problem response. */
enum Rejection: string
{
    case PasswordConfirmationRequired = 'password_confirmation_required';
    case CustomerPagesUnavailable = 'customer_pages_unavailable';
    case RegistrationClosed = 'registration_closed';
    case InvalidRequest = 'invalid_request';
    case UnsupportedForm = 'unsupported_form';
    case TokenInvalid = 'token_invalid';
    case TokenExpired = 'token_expired';
    case Challenge = 'challenge';
    case Validation = 'validation';
    case RateLimited = 'rate_limited';
    case StoreUnavailable = 'store_unavailable';

    /** A backup holds the storage of media and mail (#2095): nothing was written, the same request may be sent again later. */
    case StorageBusy = 'storage_busy';

    /** The leaked-password service did not answer (R-95-31): nothing changed, the same request may be sent again later. */
    case PasswordCheckUnavailable = 'password_check_unavailable';

    /** A one-time link (invitation, reset) that is unknown, expired, revoked, used or bound to another state (R-95-35): one neutral answer for all. */
    case LinkInvalid = 'link_invalid';

    /** A genuine but outdated link (a preference-centre link older than its lifetime): the page asks for a newer mail. */
    case LinkExpired = 'link_expired';

    /**
     * A link that counts only in a session of the account that asked for it (plan 31, R-31-39): the caller is not
     * signed in to the customer area, or is signed in to another account. Nothing was used up; the page says "sign in
     * first".
     */
    case SignInRequired = 'sign_in_required';

    /** The change would leave no `active` admin (R-32-35): nothing changed. */
    case LastAdmin = 'last_admin';

    /** An admin tried to delete their own account (#592): nothing changed. */
    case OwnAccount = 'own_account';

    /**
     * The profiles asked for leave the profile Customer out, which erases what the starter keeps of this customer. The
     * request did not say that this is wanted (`removeCustomerAccess`): nothing changed.
     */
    case CustomerAccessRemoval = 'customer_access_removal';

    /** The same request while the module Customers is off: the customer data cannot be judged or shown, so it stays. Nothing changed. */
    case CustomersModuleOff = 'customers_module_off';

    /** A compare-and-set write found the record changed by someone else (SR-07): nothing was written, the problem names the current version. */
    case VersionConflict = 'version_conflict';
    case RouteCollision = 'route_collision';
    case PathsChange = 'paths_change';
    case PublicationBlocked = 'publication_blocked';
    case MailSourceGone = 'source_gone';

    /** A reply was refused because the enquiry is spam (R-95-13): releasing it first is the way on, not a retry. */
    case ContactSpam = 'contact_spam';
    case InUse = 'in_use';

    /** The record is not in a state that allows the action (a locked campaign, a blocked sending); the violation names the reason. */
    case StateConflict = 'state_conflict';

    /** Module switches refuse fixed installation prerequisites without exposing configuration details. */
    case ModuleCore = 'module_core';
    case ModuleContentModelV4Required = 'module_content_model_v4_required';
    case ModuleActiveDependants = 'module_active_dependants';
    case ModuleRequired = 'module_required';
    case ModuleDisclosureRequired = 'module_disclosure_required';
    case StaffAccess = 'staff_access';
    case AccountExists = 'account_exists';

    /** Another customer, also one in the trash, holds the e-mail address (plan 31, R-31-01): the violation says which, `customerId` names them. */
    case CustomerExists = 'customer_exists';
    case PostGone = 'post_gone';
    case FolderNotEmpty = 'folder_not_empty';
    case NameConflict = 'name_conflict';
    case NameTaken = 'name_taken';
    case TreeRepairRequired = 'tree_repair_required';

    public function status(): int
    {
        return match ($this) {
            self::SignInRequired               => 401,
            self::PasswordConfirmationRequired => 403,
            self::CustomerPagesUnavailable,
            self::RegistrationClosed,
            self::StaffAccess,
            self::AccountExists,
            self::CustomerExists,
            self::FolderNotEmpty,
            self::TreeRepairRequired,
            self::NameConflict,
            self::NameTaken,
            self::InUse,
            self::StateConflict,
            self::ModuleCore,
            self::ModuleContentModelV4Required,
            self::ModuleActiveDependants,
            self::ModuleRequired,
            self::ModuleDisclosureRequired,
            self::PostGone,
            self::LastAdmin,
            self::OwnAccount,
            self::CustomerAccessRemoval,
            self::CustomersModuleOff,
            self::ContactSpam,
            self::MailSourceGone,
            self::PathsChange,
            self::PublicationBlocked,
            self::RouteCollision,
            self::VersionConflict => 409,
            self::LinkInvalid,
            self::LinkExpired => 410,
            self::RateLimited => 429,
            self::StoreUnavailable,
            self::StorageBusy => 503,
            default           => 422,
        };
    }
}
