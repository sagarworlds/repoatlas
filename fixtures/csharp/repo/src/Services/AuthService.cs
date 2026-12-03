using System;
using Newtonsoft.Json;
using App.Models;
using App.Billing;
using UserAlias = App.Models.User;

namespace App.Services;

public class AuthService
{
    private readonly BillingService _billing;

    public AuthService(BillingService billing)
    {
        _billing = billing;
    }

    public static bool Verify(User user)
    {
        user.Audit();
        return true;
    }

    public void Register()
    {
        var created = User.Create("ada");
        var u = new UserAlias("bob");
        u.Save();
        u.Audit();
        _billing.Charge(u);
        var json = JsonConvert.SerializeObject(u);
        Console.WriteLine(json);
        MysteryCall();
    }
}
