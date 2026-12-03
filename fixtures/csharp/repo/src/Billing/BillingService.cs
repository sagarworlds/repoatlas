using App.Models;
using App.Services;

namespace App.Billing;

public class BillingService
{
    public void Charge(User user)
    {
        if (AuthService.Verify(user))
        {
            user.Save();
        }
    }
}
